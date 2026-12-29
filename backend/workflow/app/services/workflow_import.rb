# Creates a workflow from a template file (ENG-TEMPLATES): the signature is
# checked first, then the format, then the usual save-time rules, with the
# importer's connections in place of the author's. Any failure creates nothing.
class WorkflowImport
  MAX_BYTES = 1.megabyte
  # An older supported version would be converted here before validation.
  SUPPORTED_VERSIONS = [ WorkflowTemplate::FORMAT_VERSION ].freeze

  def self.create!(user_id:, file:, connections:)
    new(file, connections).create!(user_id)
  end

  def initialize(file, connections)
    @file = file
    @connections = connections || {}
  end

  def create!(user_id)
    check_connections_param
    payload = read_payload
    WorkflowInputValidator.validate!(payload)

    Workflow.transaction do
      catalog = CatalogSnapshot.current_for_save
      raise ApiProblem.catalog_unavailable if catalog.nil?

      bind_connections(payload, catalog.catalog)
      WorkflowInputValidator.validate!(payload)
      Workflow.create_with_version!(
        user_id: user_id,
        name: payload["name"],
        definition: payload.slice("trigger", "nodes", "edges")
      )
    end
  end

  private

  def check_connections_param
    return if @connections.is_a?(Hash) && @connections.values.all?(String)

    raise ApiProblem.validation_failed(
      [ { location: "query.connections", code: "VALIDATION_FAILED", message: "must map a service to a connection id" } ]
    )
  end

  def read_payload
    if @file.to_s.bytesize > MAX_BYTES
      raise ApiProblem.validation_failed(
        [ { location: "body", code: "VALIDATION_FAILED", message: "the file is larger than 1 MiB" } ]
      )
    end

    document = TemplateSignature.verify!(@file)
    unless document["format"] == WorkflowTemplate::FORMAT && SUPPORTED_VERSIONS.include?(document["formatVersion"])
      raise ApiProblem.template_version_unsupported
    end

    document.slice("name", "trigger", "nodes", "edges")
  end

  # One connection per service a node requires. workflow-service does not know
  # the connections themselves: like on create, the Worker checks the owner.
  # An unknown type is left to the save-time rules.
  def bind_connections(payload, catalog)
    specs = WorkflowCatalogValidator.node_definitions(catalog)
    missing = []
    instances = [ [ nil, payload["trigger"] ] ] + payload["nodes"].map { |node| [ node["id"], node ] }

    instances.each do |node_id, instance|
      instance.delete("connectionId")
      service = specs.dig(instance["type"], "requires", "connection")
      next if service.nil?

      connection_id = @connections[service]
      if connection_id.present?
        instance["connectionId"] = connection_id
      else
        entry = {
          location: "query.connections.#{service}",
          code: "CONNECTION_REQUIRED",
          message: "#{instance["type"]} needs a #{service} connection"
        }
        entry[:nodeId] = node_id if node_id
        missing << entry
      end
    end
    raise ApiProblem.workflow_invalid(missing) if missing.any?
  end
end
