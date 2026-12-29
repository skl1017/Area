# Fail at startup rather than on the first export.
Rails.application.config.after_initialize do
  TemplateSignature.keys
rescue TemplateSignature::InvalidKey => e
  abort "workflow: #{e.message}"
end
