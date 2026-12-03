Rails.application.config.after_initialize do
  Rails.logger.info(event: "startup", service: "workflow", env: Rails.env, port: ENV.fetch("PORT", "8080"))
end
