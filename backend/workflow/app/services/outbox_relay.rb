# Polls pending outbox rows and publishes them to RabbitMQ (at-least-once via DB + confirms).
module OutboxRelay
  INTERVAL_SEC = 1
  BATCH_SIZE = 100
  EXCHANGE_NAME = "area.jobs"

  @mutex = Mutex.new

  class << self
    def start!
      @mutex.synchronize do
        return @thread if @thread&.alive?

        @stop = false
        @thread = Thread.new { run_loop }
        @thread.name = "outbox-relay"
        @thread
      end
    end

    def stop!
      @mutex.synchronize do
        @stop = true
        @thread&.join(5)
        @thread = nil
      end
    end

    def drain_once!
      publish_batch
    end

    private

    def run_loop
      loop do
        break if @stop

        publish_batch
        sleep INTERVAL_SEC
      end
    rescue StandardError => e
      Rails.logger.error("outbox relay stopped: #{e.class}: #{e.message}")
    end

    def publish_batch
      rows = Outbox.transaction do
        Outbox.lock("FOR UPDATE SKIP LOCKED")
          .pending
          .limit(BATCH_SIZE)
          .to_a
      end
      return if rows.empty?

      with_channel do |channel, exchange|
        rows.each do |row|
          exchange.publish(
            row.payload.to_json,
            routing_key: row.routing_key,
            persistent: true,
            content_type: "application/json"
          )
        end
        raise "publish not confirmed" unless channel.wait_for_confirms
      end

      now = Time.current
      Outbox.transaction do
        rows.each { |row| row.update!(sent_at: now) }
      end
    end

    def with_channel
      connection = Rabbitmq.connection
      channel = connection.create_channel
      channel.confirm_select
      exchange = channel.direct(EXCHANGE_NAME, durable: true)
      yield channel, exchange
    ensure
      channel&.close if channel&.open?
    end
  end
end
