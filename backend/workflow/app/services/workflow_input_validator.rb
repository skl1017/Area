require "json_schemer"

class WorkflowInputValidator
  SCHEMA_PATH = Rails.root.join("app/schemas/workflow_input.json").freeze

  def self.validate!(payload)
    new.validate!(payload)
  end

  def validate!(payload)
    errors = schemer.validate(payload).to_a
    return if errors.empty?

    raise ApiProblem.validation_failed(errors.map { |error| map_error(error) })
  end

  private

  def schemer
    @schemer ||= ::JSONSchemer.schema(SCHEMA_PATH)
  end

  def map_error(error)
    pointer = error["data_pointer"].to_s
    location = pointer.empty? ? "body" : "body#{pointer}"
    {
      location: location,
      code: "VALIDATION_FAILED",
      message: error["error"] || error["type"] || "invalid value"
    }
  end
end
