require "test_helper"

class CatalogConsumerTest < ActiveSupport::TestCase
  include CatalogTestHelper

  # stop! leaves @stop set, and deliver then requeues instead of retrying:
  # every test starts from a consumer that was never stopped.
  setup { CatalogConsumer.instance_variable_set(:@stop, false) }

  class FakeQueue
    attr_reader :name, :options, :bindings, :subscribe_options, :handler

    def initialize(name, options)
      @name = name
      @options = options
      @bindings = []
    end

    def bind(exchange, routing_key:)
      @bindings << [ exchange, routing_key ]
    end

    def subscribe(**options, &handler)
      @subscribe_options = options
      @handler = handler
    end
  end

  class FakeChannel
    attr_reader :prefetch_count, :exchanges, :queues, :acks, :rejects
    attr_writer :open

    def initialize
      @open = true
      @exchanges = []
      @queues = []
      @acks = []
      @rejects = []
    end

    def prefetch(count)
      @prefetch_count = count
    end

    def topic(name, durable:)
      @exchanges << [ name, durable ]
      name
    end

    def queue(name, **options)
      FakeQueue.new(name, options).tap { |queue| @queues << queue }
    end

    def ack(tag)
      @acks << tag
    end

    def reject(tag, requeue)
      @rejects << [ tag, requeue ]
    end

    def open?
      @open
    end

    def close
      @open = false
    end
  end

  FakeDelivery = Struct.new(:delivery_tag)

  def body(envelope = announced)
    envelope.to_json
  end

  test "subscribe declares the topology the Worker declares" do
    channel = FakeChannel.new
    connection = Object.new
    connection.define_singleton_method(:create_channel) { channel }

    CatalogConsumer.subscribe!(connection)

    assert_equal 1, channel.prefetch_count
    assert_equal [ [ "area.events", true ] ], channel.exchanges
    queue = channel.queues.sole
    assert_equal "q.workflow.catalog", queue.name
    assert_equal({ durable: true, arguments: { "x-queue-type" => "quorum" } }, queue.options)
    assert_equal [ [ "area.events", "catalog.announced" ] ], queue.bindings
    assert_equal [ :manual_ack, :on_cancellation ], queue.subscribe_options.keys
    assert queue.subscribe_options[:manual_ack]

    queue.handler.call(FakeDelivery.new(7), nil, body)
    assert_equal [ 7 ], channel.acks
    assert_equal HASH_A, CatalogSnapshot.current_hash
  ensure
    CatalogConsumer.stop!
  end

  test "a consumer cancelled by the broker, or a closed channel, subscribes again" do
    channel = FakeChannel.new
    connection = Object.new
    connection.define_singleton_method(:create_channel) { channel }
    connection.define_singleton_method(:closed?) { false }
    connection.define_singleton_method(:open?) { true }

    CatalogConsumer.subscribe!(connection)
    assert CatalogConsumer.send(:subscribed?)

    channel.queues.sole.subscribe_options[:on_cancellation].call(nil)
    assert_not CatalogConsumer.send(:subscribed?)

    CatalogConsumer.subscribe!(connection)
    assert CatalogConsumer.send(:subscribed?)
    channel.open = false
    assert_not CatalogConsumer.send(:subscribed?)
  ensure
    CatalogConsumer.stop!
  end

  test "handle stores a valid announcement, then ignores the same hash" do
    assert CatalogConsumer.handle(body)
    assert_not CatalogConsumer.handle(body)
    assert_equal HASH_A, CatalogSnapshot.current_hash
  end

  test "handle rejects unusable announcements" do
    cases = {
      "not JSON" => "{",
      "not an object" => "[]",
      "wrong type" => body(announced.merge("type" => "run.queued")),
      "no occurredAt" => body(announced.except("occurredAt")),
      "bad occurredAt" => body(announced(at: "yesterday")),
      "no data" => body(announced.except("data")),
      "bad schemaVersion" => body(announced.tap { |e| e["data"]["catalog"]["schemaVersion"] = "2.0" }),
      "bad hash" => body(announced(hash: "sha256:nope")),
      "no services" => body(announced.tap { |e| e["data"]["catalog"].delete("services") }),
      "missing locale" => body(announced.tap { |e| e["data"]["translations"].delete("fr") }),
      "non-string label" => body(announced.tap { |e| e["data"]["translations"]["en"]["x"] = 1 })
    }
    cases.each do |name, payload|
      assert_raises(CatalogConsumer::InvalidMessage, name) { CatalogConsumer.handle(payload) }
    end
    assert_nil CatalogSnapshot.current_hash
  end

  test "deliver acks a stored message" do
    channel = FakeChannel.new
    CatalogConsumer.deliver(channel, 1, body)
    assert_equal [ 1 ], channel.acks
    assert_empty channel.rejects
  end

  test "deliver rejects an invalid message without requeue" do
    channel = FakeChannel.new
    CatalogConsumer.deliver(channel, 2, "{")
    assert_empty channel.acks
    assert_equal [ [ 2, false ] ], channel.rejects
  end

  test "deliver retries a failed store while the message stays unacked" do
    channel = FakeChannel.new
    failures = 2
    waits = []
    original_record = CatalogSnapshot.method(:record!)
    original_wait = CatalogConsumer.method(:wait)
    CatalogSnapshot.define_singleton_method(:record!) do |**args|
      raise ActiveRecord::ConnectionNotEstablished, "down" if (failures -= 1) >= 0

      original_record.call(**args)
    end
    CatalogConsumer.define_singleton_method(:wait) { |seconds| waits << seconds }

    CatalogConsumer.deliver(channel, 3, body)
    assert_equal [ 1, 2 ], waits
    assert_equal [ 3 ], channel.acks
    assert_empty channel.rejects
    assert_equal HASH_A, CatalogSnapshot.current_hash
  ensure
    CatalogSnapshot.define_singleton_method(:record!, original_record)
    CatalogConsumer.define_singleton_method(:wait, original_wait)
  end

  test "deliver requeues a failed store once the channel is closed" do
    channel = FakeChannel.new
    channel.open = false
    original_record = CatalogSnapshot.method(:record!)
    CatalogSnapshot.define_singleton_method(:record!) { |**| raise ActiveRecord::ConnectionNotEstablished, "down" }

    CatalogConsumer.deliver(channel, 4, body)
    assert_empty channel.acks
    assert_equal [ [ 4, true ] ], channel.rejects
  ensure
    CatalogSnapshot.define_singleton_method(:record!, original_record)
  end
end
