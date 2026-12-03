Rails.application.configure do
  config.enable_reloading = false
  config.eager_load = false
  config.consider_all_requests_local = true
  config.active_support.deprecation = :stderr

  # No schema yet, and the smoke tests must not need a running database.
  config.active_record.maintain_test_schema = false
end
