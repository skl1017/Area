# Supervised consumer of one queue bound to area.events, shared by the
# consumers of workflow-service. Bunny recovers the channel, the queue and the
# consumer after a network failure; the supervisor thread subscribes again only
# when there is no usable connection (broker down at boot, connection closed).
#
# A consumer module extends EventConsumer and defines:
# - QUEUE_NAME, ROUTING_KEY, QUEUE_ARGUMENTS and InvalidMessage;
# - handle(body), which raises InvalidMessage for a body that can never be applied.
module EventConsumer
  EXCHANGE_NAME = "area.events"
  MIN_RETRY_SEC = 1
  MAX_RETRY_SEC = 30
  CHECK_INTERVAL_SEC = 1

  def start!
    consumer_mutex.synchronize do
      return @thread if @thread&.alive?

      @stop = false
      @thread = Thread.new { supervise }
      @thread.name = thread_name
      @thread
    end
  end

  def stop!
    consumer_mutex.synchronize do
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
      queue = channel.queue(self::QUEUE_NAME, durable: true, arguments: self::QUEUE_ARGUMENTS)
      queue.bind(exchange, routing_key: self::ROUTING_KEY)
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

  # Acks, or rejects, one delivery. A failed handle (database down) is retried
  # with a backoff while the message stays unacked: requeueing it would spend
  # the delivery limit of the quorum queue and drop the message.
  def deliver(channel, tag, body)
    delay = MIN_RETRY_SEC
    begin
      handle(body)
      channel.ack(tag)
    rescue self::InvalidMessage => e
      Rails.logger.error("#{self::ROUTING_KEY} rejected: #{e.message}")
      safely { channel.reject(tag, false) }
    rescue StandardError => e
      if @stop || !channel.open?
        safely { channel.reject(tag, true) }
        return
      end

      Rails.logger.error("#{self::ROUTING_KEY} not applied, retry in #{delay}s: #{e.class}: #{e.message}")
      wait(delay)
      delay = [ delay * 2, MAX_RETRY_SEC ].min
      retry
    end
  end

  # Pause between two attempts; replaced in tests.
  def wait(seconds)
    sleep seconds
  end

  private

  def consumer_mutex
    @consumer_mutex ||= Mutex.new
  end

  def thread_name
    "consumer-#{self::QUEUE_NAME}"
  end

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
        Rails.logger.info("subscribed to #{self::QUEUE_NAME}")
      rescue StandardError => e
        Rails.logger.warn("#{self::QUEUE_NAME} consumer: #{e.class}: #{e.message}, retry in #{delay}s")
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
    Rails.logger.warn("#{self::QUEUE_NAME} consumer: #{e.class}: #{e.message}")
    nil
  end
end
