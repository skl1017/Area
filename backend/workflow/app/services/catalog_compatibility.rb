# A node's `version` is bumped when its inputs or outputs change: a workflow
# breaks when a node it uses is gone, or changed version or kind.
module CatalogCompatibility
  NODE_REMOVED = "NODE_REMOVED"
  VERSION_CHANGED = "VERSION_CHANGED"
  KIND_CHANGED = "KIND_CHANGED"

  module_function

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

  # Tolerates any shape: a malformed row must not stop catalog ingestion.
  def node_types(definition)
    return [] unless definition.is_a?(Hash)

    trigger = definition["trigger"]
    nodes = definition["nodes"].is_a?(Array) ? definition["nodes"] : []
    types = [ trigger.is_a?(Hash) ? trigger["type"] : nil ]
    nodes.each { |node| types << node["type"] if node.is_a?(Hash) }
    types.select { |type| type.is_a?(String) }.uniq
  end

  # Without a baseline entry, only a removed node can be detected.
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
