# Consumes catalog.announced from area.events and stores the catalog
# (doc/api/v0/catalog.asyncapi.yaml). Bunny recovers the channel, the queue and
# the consumer after a network failure; the supervisor thread subscribes again
# only when there is no usable connection (broker down at boot, connection closed).
module CatalogConsumer
  EXCHANGE_NAME = "area.events"
  QUEUE_NAME = "q.workflow.catalog"
  ROUTING_KEY = "catalog.announced"
  # Exactly the arguments the Worker declares (backend/worker/internal/broker/topology.go),
  # or RabbitMQ refuses the second declaration with PRECONDITION_FAILED.
  QUEUE_ARGUMENTS = { "x-queue-type" => "quorum" }.freeze
  HASH_PATTERN = /\Asha256:[0-9a-f]{64}\z/
  LOCALES = %w[en fr].freeze
  MIN_RETRY_SEC = 1
  MAX_RETRY_SEC = 30
  CHECK_INTERVAL_SEC = 1

  # An announcement that can never be stored: rejected without requeue.
  class InvalidMessage < StandardError; end

  @mutex = Mutex.new

  class << self
    def start!
      @mutex.synchronize do
        return @thread if @thread&.alive?

        @stop = false
        @thread = Thread.new { supervise }
        @thread.name = "catalog-consumer"
        @thread
      end
    end

    def stop!
      @mutex.synchronize do
        @stop = true
        @thread&.join(5)
        @thread = nil
        close_channel
      end
    end

    # Declares the topology and starts consuming on a new channel of connection.
    def subscribe!(connection = Rabbitmq.connection)
      channel = connection.create_channel
      begin
        channel.prefetch(1)
        exchange = channel.topic(EXCHANGE_NAME, durable: true)
        queue = channel.queue(QUEUE_NAME, durable: true, arguments: QUEUE_ARGUMENTS)
        queue.bind(exchange, routing_key: ROUTING_KEY)
        @cancelled = false
        on_cancellation = ->(*) { @cancelled = true }
        queue.subscribe(manual_ack: true, on_cancellation: on_cancellation) do |delivery_info, _properties, body|
          deliver(channel, delivery_info.delivery_tag, body)
        end
      rescue StandardError
        safely { channel.close if channel.open? }
        raise
      end
      @connection = connection
      @channel = channel
    end

    # Acks, or rejects, one delivery. A failed store (database down) is retried
    # with a backoff while the message stays unacked: requeueing it would spend
    # the delivery limit of the quorum queue and drop the only announcement.
    def deliver(channel, tag, body)
      delay = MIN_RETRY_SEC
      begin
        handle(body)
        channel.ack(tag)
      rescue InvalidMessage => e
        Rails.logger.error("catalog.announced rejected: #{e.message}")
        safely { channel.reject(tag, false) }
      rescue StandardError => e
        if @stop || !channel.open?
          safely { channel.reject(tag, true) }
          return
        end

        Rails.logger.error("catalog.announced not stored, retry in #{delay}s: #{e.class}: #{e.message}")
        wait(delay)
        delay = [ delay * 2, MAX_RETRY_SEC ].min
        retry
      end
    end

    # Validates an envelope and stores its catalog. Returns true when the hash
    # was new. Raises InvalidMessage when the body is unusable.
    def handle(body)
      envelope = parse(body)
      data = envelope["data"]
      Rails.application.executor.wrap do
        CatalogSnapshot.record!(
          catalog: data["catalog"],
          translations: data["translations"],
          announced_at: envelope["occurredAt"]
        )
      end
    end

    # Pause between two attempts; replaced in tests.
    def wait(seconds)
      sleep seconds
    end

    private

    def supervise
      delay = MIN_RETRY_SEC
      until @stop
        if subscribed?
          delay = MIN_RETRY_SEC
          sleep CHECK_INTERVAL_SEC
          next
        end

        begin
          close_channel
          subscribe!
          Rails.logger.info("catalog consumer subscribed to #{QUEUE_NAME}")
        rescue StandardError => e
          Rails.logger.warn("catalog consumer: #{e.class}: #{e.message}, retry in #{delay}s")
          sleep delay
          delay = [ delay * 2, MAX_RETRY_SEC ].min
        end
      end
    end

    # A connection being recovered by Bunny is not closed: its channel and
    # consumer come back. On an open connection, the channel must be open and
    # the consumer not cancelled by the broker (queue deleted, for instance).
    def subscribed?
      return false if @connection.nil? || @connection.closed? || @cancelled
      return true unless @connection.open?

      @channel&.open? || false
    end

    def close_channel
      channel = @channel
      @channel = nil
      @connection = nil
      safely { channel.close if channel&.open? }
    end

    # A closed channel cannot ack or reject: the broker redelivers on its own.
    def safely
      yield
    rescue StandardError => e
      Rails.logger.warn("catalog consumer: #{e.class}: #{e.message}")
      nil
    end

    def parse(body)
      envelope = JSON.parse(body)
      invalid!("not a JSON object") unless envelope.is_a?(Hash)
      invalid!("type is #{envelope["type"].inspect}") unless envelope["type"] == ROUTING_KEY

      envelope["occurredAt"] = occurred_at(envelope["occurredAt"])
      data = envelope["data"]
      invalid!("data is not an object") unless data.is_a?(Hash)
      validate_catalog!(data["catalog"])
      validate_translations!(data["translations"])
      envelope
    rescue JSON::ParserError => e
      invalid!("invalid JSON: #{e.message.truncate(120)}")
    end

    def occurred_at(value)
      invalid!("occurredAt is missing") unless value.is_a?(String)
      Time.iso8601(value)
    rescue ArgumentError
      invalid!("occurredAt is not an ISO 8601 time")
    end

    def validate_catalog!(catalog)
      invalid!("catalog is not an object") unless catalog.is_a?(Hash)
      invalid!("unsupported schemaVersion #{catalog["schemaVersion"].inspect}") unless catalog["schemaVersion"] == "1.0"
      invalid!("invalid catalogHash") unless catalog["catalogHash"].is_a?(String) && HASH_PATTERN.match?(catalog["catalogHash"])
      invalid!("services is not an array") unless catalog["services"].is_a?(Array)
    end

    def validate_translations!(translations)
      invalid!("translations is not an object") unless translations.is_a?(Hash)
      LOCALES.each do |locale|
        labels = translations[locale]
        invalid!("translations.#{locale} is missing") unless labels.is_a?(Hash)
        invalid!("translations.#{locale} has a non-string label") unless labels.values.all?(String)
      end
    end

    def invalid!(message)
      raise InvalidMessage, message
    end
  end
end
