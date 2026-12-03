# Long-lived, lazily created RabbitMQ connection with automatic recovery.
module Rabbitmq
  MUTEX = Mutex.new

  def self.connection
    MUTEX.synchronize do
      @connection = nil if @connection&.closed?
      @connection ||= start(build)
    end
  end

  # Raises unless the broker is reachable right now.
  def self.check!
    raise "connection not open" unless connection.open?
    true
  end

  def self.close
    MUTEX.synchronize do
      @connection&.close
      @connection = nil
    end
  rescue StandardError
    nil
  end

  def self.start(conn)
    conn.start
  rescue StandardError
    # Do not leak the heartbeat/reader threads of a connection that never opened.
    begin
      conn.close
    rescue StandardError
      nil
    end
    raise
  end
  private_class_method :start

  def self.build
    uri = URI.parse(ENV.fetch("AMQP_URL"))
    vhost = URI.decode_www_form_component(uri.path.to_s.delete_prefix("/"))
    Bunny.new(
      host: uri.host,
      port: uri.port || 5672,
      user: URI.decode_www_form_component(uri.user || "guest"),
      password: URI.decode_www_form_component(uri.password || "guest"),
      vhost: vhost.empty? ? "/" : vhost,
      tls: uri.scheme == "amqps",
      automatically_recover: true,
      network_recovery_interval: 2,
      connection_timeout: 2,
      read_timeout: 2,
      write_timeout: 2,
      heartbeat: 5,
      logger: Rails.logger
    )
  end
  private_class_method :build
end
