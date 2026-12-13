# Decides whether a workflow definition still matches a new catalog
# (doc/ARCHITECTURE.md, Catalogue). A node's `version` is bumped when its inputs
# or outputs change, so a node used by the workflow is incompatible when it is
# gone, or when its version or kind differs from the catalog the workflow was
# saved with. Config and template rules belong to save-time validation (T049).
module CatalogCompatibility
  NODE_REMOVED = "NODE_REMOVED"
  VERSION_CHANGED = "VERSION_CHANGED"
  KIND_CHANGED = "KIND_CHANGED"

  module_function

  # { "github.create_issue" => { "kind" => "reaction", "version" => 1 }, ... }
  def node_index(catalog)
    return {} unless catalog.is_a?(Hash)

    Array(catalog["services"]).each_with_object({}) do |service, index|
      next unless service.is_a?(Hash)

      Array(service["nodes"]).each do |node|
        next unless node.is_a?(Hash) && node["type"].is_a?(String)

        index[node["type"]] = { "kind" => node["kind"], "version" => node["version"] }
      end
    end
  end

  # Node types used by a stored definition: the trigger and every node.
  # Tolerates any shape: a malformed row must not stop catalog ingestion.
  def node_types(definition)
    return [] unless definition.is_a?(Hash)

    trigger = definition["trigger"]
    nodes = definition["nodes"].is_a?(Array) ? definition["nodes"] : []
    types = [ trigger.is_a?(Hash) ? trigger["type"] : nil ]
    nodes.each { |node| types << node["type"] if node.is_a?(Hash) }
    types.select { |type| type.is_a?(String) }.uniq
  end

  # Breaking changes between baseline (the index the workflow was saved with,
  # nil when unknown) and current, for the node types of definition.
  # Without a baseline entry, only a removed node can be detected.
  # Returns [{ nodeType:, reason: }], empty when compatible.
  def breaking_changes(definition, baseline, current)
    node_types(definition).filter_map do |type|
      now = current[type]
      next { nodeType: type, reason: NODE_REMOVED } if now.nil?

      before = baseline&.dig(type)
      next if before.nil?
      next { nodeType: type, reason: KIND_CHANGED } if before["kind"] != now["kind"]
      next { nodeType: type, reason: VERSION_CHANGED } if before["version"] != now["version"]

      nil
    end
  end
end
