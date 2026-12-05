require "test_helper"

class OutboxRelayTest < ActiveSupport::TestCase
  FakeExchange = Struct.new(:messages) do
    def publish(body, **options)
      messages << [ body, options ]
    end
  end

  FakeChannel = Struct.new(:exchange) do
    def confirm_select; end

    def wait_for_confirms
      true
    end

    def open?
      true
    end

    def close; end

    def direct(_name, durable:)
      exchange
    end
  end

  test "drain_once publishes and marks outbox row sent" do
    payload = { "hello" => "world" }
    row = Outbox.create!(
      exchange: "area.jobs",
      routing_key: "workflow.run",
      payload: payload
    )

    exchange = FakeExchange.new([])
    channel = FakeChannel.new(exchange)
    fake_connection = Object.new
    fake_connection.define_singleton_method(:create_channel) { channel }

    original_connection = Rabbitmq.method(:connection)
    Rabbitmq.define_singleton_method(:connection) { fake_connection }
    OutboxRelay.drain_once!
    assert_equal 1, exchange.messages.length
    assert_equal payload.to_json, exchange.messages.first[0]
    assert_equal "workflow.run", exchange.messages.first[1][:routing_key]
    assert row.reload.sent_at.present?
  ensure
    Rabbitmq.define_singleton_method(:connection, original_connection)
  end
end
