Rails.application.configure do
  config.enable_reloading = false
  config.eager_load = false
  config.consider_all_requests_local = true
  config.active_support.deprecation = :stderr
  # Uses the same DATABASE_URL as development (workflow_db); avoid db:test:purge.
  config.active_record.maintain_test_schema = false
end
