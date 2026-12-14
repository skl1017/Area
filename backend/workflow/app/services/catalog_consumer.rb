# Consumes catalog.announced from area.events and stores the catalog
# (doc/api/v0/catalog.asyncapi.yaml). Supervision, ack and retries: EventConsumer.
module CatalogConsumer
  extend EventConsumer

  QUEUE_NAME = "q.workflow.catalog"
  ROUTING_KEY = "catalog.announced"
  # Exactly the arguments the Worker declares (backend/worker/internal/broker/topology.go),
  # or RabbitMQ refuses the second declaration with PRECONDITION_FAILED.
  QUEUE_ARGUMENTS = { "x-queue-type" => "quorum" }.freeze
  HASH_PATTERN = /\Asha256:[0-9a-f]{64}\z/
  LOCALES = %w[en fr].freeze

  # An announcement that can never be stored: rejected without requeue.
  class InvalidMessage < StandardError; end

  class << self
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

    private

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
