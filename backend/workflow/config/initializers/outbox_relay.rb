if ENV["OUTBOX_RELAY"] == "true" && !Rails.env.test?
  Rails.application.config.after_initialize do
    OutboxRelay.start!
  end

  at_exit { OutboxRelay.stop! }
end
