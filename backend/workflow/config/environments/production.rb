require "active_support/core_ext/integer/time"

Rails.application.configure do
  config.enable_reloading = false
  config.eager_load = true
  config.consider_all_requests_local = false

  # TLS is terminated by the gateway.
  config.assume_ssl = false
  config.force_ssl = false

  # JSON logs on stdout.
  $stdout.sync = true
  config.logger = ActiveSupport::Logger.new($stdout).tap { |logger| logger.formatter = JsonLogFormatter.new }
  config.log_level = ENV.fetch("RAILS_LOG_LEVEL", "info")
  config.silence_healthcheck_path = %r{\A/health/}

  config.active_support.report_deprecations = false
  config.i18n.fallbacks = true
  config.active_record.dump_schema_after_migration = false
  config.active_record.attributes_for_inspect = [ :id ]
end
