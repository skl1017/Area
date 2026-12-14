# Save-time rules that need the catalog (T049): node types, config against
# the declared inputs, and {{ nodeId.key }} references against the outputs of
# ancestors. Returns errors; WorkflowValidator raises them with the structure
# errors. Connections (CONNECTION_*) are checked elsewhere.
class WorkflowCatalogValidator
  TRIGGER_ID = WorkflowStructureValidator::TRIGGER_ID
  TEXT_TYPES = %w[string url email datetime].freeze
  # Outputs whose value is a JSON object, so a path below them resolves.
  OBJECT_TYPES = %w[object file].freeze
  # The text forms of a number that Go strconv.ParseFloat reads (no hex).
  NUMBER_TEXT = /\A[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\z|\A[+-]?(?:inf|infinity|nan)\z/i
  TEMPLATE_CODES = {
    TemplateReference::SYNTAX => "TEMPLATE_SYNTAX",
    TemplateReference::NOT_AN_ANCESTOR => "TEMPLATE_NOT_ANCESTOR",
    TemplateReference::UNDECLARED_KEY => "TEMPLATE_UNKNOWN_KEY"
  }.freeze
  TYPE_CHECKS = {
    "string" => ->(v) { v.is_a?(String) },
    "url" => ->(v) { v.is_a?(String) },
    "email" => ->(v) { v.is_a?(String) },
    "datetime" => ->(v) { v.is_a?(String) },
    "number" => ->(v) { v.is_a?(Numeric) },
    "boolean" => ->(v) { v == true || v == false },
    "object" => ->(v) { v.is_a?(Hash) },
    "array" => ->(v) { v.is_a?(Array) },
    "file" => ->(v) { v.is_a?(Hash) && v["ref"].is_a?(String) }
  }.freeze

  def self.errors(definition, catalog)
    new(definition, catalog).errors
  end

  # type => catalog node, tolerant of any shape like CatalogCompatibility.
  def self.node_definitions(catalog)
    return {} unless catalog.is_a?(Hash)

    Array(catalog["services"]).each_with_object({}) do |service, index|
      next unless service.is_a?(Hash)

      Array(service["nodes"]).each do |node|
        index[node["type"]] = node if node.is_a?(Hash) && node["type"].is_a?(String)
      end
    end
  end

  def initialize(definition, catalog)
    @trigger = definition["trigger"] || {}
    @nodes = definition["nodes"] || []
    @edges = definition["edges"] || []
    @catalog = self.class.node_definitions(catalog)
    @errors = []
  end

  def errors
    check_instance(TRIGGER_ID, @trigger, "body.trigger", trigger: true)
    @nodes.each_with_index do |node, index|
      check_instance(node["id"], node, "body.nodes[#{index}]", trigger: false)
    end
    @errors
  end

  private

  # One instance: the trigger or a node of `nodes`.
  def check_instance(id, instance, location, trigger:)
    spec = @catalog[instance["type"]]
    node_id = trigger ? nil : id
    if spec.nil?
      add("#{location}.type", "UNKNOWN_NODE_TYPE", "#{instance["type"]} is not in the catalog", node_id)
      return
    end

    if trigger && spec["kind"] != "trigger"
      add("#{location}.type", "NOT_A_TRIGGER", "#{instance["type"]} is not a trigger", node_id)
    elsif !trigger && spec["kind"] == "trigger"
      add("#{location}.type", "TRIGGER_IN_NODES", "#{instance["type"]} is a trigger", node_id)
    end

    check_config(id, instance["config"] || {}, inputs_of(spec), "#{location}.config", node_id)
  end

  def check_config(id, config, inputs, location, node_id)
    config.each_key do |key|
      next if inputs.key?(key)

      add("#{location}.#{key}", "UNKNOWN_INPUT", "#{key} is not an input of this node", node_id)
    end

    inputs.each do |key, input|
      value = config[key]
      where = "#{location}.#{key}"
      if value.nil?
        add(where, "MISSING_INPUT", "#{key} is required", node_id) if input["required"]
      elsif TemplateReference.template?(value) && input["templatable"]
        check_template(id, value, where, node_id)
      elsif TemplateReference.template?(value)
        add(where, "NOT_TEMPLATABLE", "#{key} does not accept {{ }} references", node_id)
      elsif (message = value_error(value, input))
        add(where, "INVALID_INPUT_TYPE", message, node_id)
      end
    end
  end

  # A template is resolved by the Worker, then fitted to the input type.
  def check_template(id, value, where, node_id)
    error = TemplateReference.validate(value, ancestors_of(id), declared_keys, object_keys)
    return if error.nil?

    message = case error.code
    when TemplateReference::NOT_AN_ANCESTOR then "#{error.detail} is not an ancestor of #{id}"
    when TemplateReference::UNDECLARED_KEY then "#{error.detail} is not an output of its node"
    else error.detail
    end
    add(where, TEMPLATE_CODES.fetch(error.code), message, node_id)
  end

  def value_error(value, input)
    input["templatable"] && value.is_a?(String) ? text_error(value, input) : type_error(value, input)
  end

  # Each key is referenced as {{ nodeId.key }}: an identifier, published once.
  def output_keys_error(value)
    valid = value.is_a?(Array) && value.all? { |key| key.is_a?(String) && TemplateReference::KEY.match?(key) }
    return "must be a list of identifiers ([A-Za-z_][A-Za-z0-9_]*)" unless valid
    return "must not repeat a key" unless value.uniq.length == value.length

    nil
  end

  def options_error(value, input)
    options = Array(input["options"]).filter_map { |option| option["value"] if option.is_a?(Hash) }
    "must be one of #{options.join(", ")}" if options.any? && !options.include?(value)
  end

  # Catalog `pattern`: a RE2 expression a literal string must match. Empty
  # optional values skip it; templates are checked elsewhere.
  def pattern_error(value, input)
    pattern = input["pattern"]
    return nil unless pattern.is_a?(String) && !pattern.empty?
    return nil unless value.is_a?(String)
    return nil if value.empty? && !input["required"]

    "must match #{pattern}" unless Regexp.new(pattern).match?(value)
  rescue RegexpError
    nil
  end

  # A literal string of a templatable input goes through the Worker's fit
  # like a resolved template: number and boolean take their text form, and
  # "" leaves an optional input unset.
  def text_error(value, input)
    if (message = options_error(value, input))
      return message
    end
    if (message = pattern_error(value, input))
      return message
    end

    type = input["type"]
    return nil if TEXT_TYPES.include?(type) || !TYPE_CHECKS.key?(type)
    return nil if value.empty? && !input["required"]

    ok = case type
    when "number" then NUMBER_TEXT.match?(value.strip)
    when "boolean" then %w[true false].include?(value)
    else false
    end
    ok ? nil : "must be of type #{type}"
  end

  def type_error(value, input)
    return output_keys_error(value) if input["outputKeys"]
    if (message = options_error(value, input))
      return message
    end
    if (message = pattern_error(value, input))
      return message
    end

    type = input["type"]
    # Clients show an unknown type as text; the Worker checks it.
    check = TYPE_CHECKS[type]
    check.nil? || check.call(value) ? nil : "must be of type #{type}"
  end

  def inputs_of(spec)
    Array(spec["inputs"]).each_with_object({}) do |input, by_key|
      by_key[input["key"]] = input if input.is_a?(Hash) && input["key"].is_a?(String)
    end
  end

  # The vertices from which id is reachable. Defined on any graph: an invalid
  # one is refused by WorkflowStructureValidator anyway.
  def ancestors_of(id)
    @incoming ||= @edges.group_by { |edge| edge["to"] }
    @ancestors ||= {}
    @ancestors[id] ||= begin
      seen = Set.new
      queue = [ id ]
      until queue.empty?
        (@incoming[queue.shift] || []).each do |edge|
          from = edge["from"]
          next if seen.include?(from)

          seen.add(from)
          queue.push(from)
        end
      end
      seen.delete(id)
      seen
    end
  end

  # node id => keys it publishes. A dynamicOutputs node publishes the strings
  # of its outputKeys input, in the config of this instance.
  def declared_keys
    @declared_keys ||= begin
      instances.each_with_object({}) do |(id, instance), declared|
        spec = @catalog[instance["type"]]
        next if spec.nil? || declared.key?(id)

        declared[id] = keys_of(spec, instance["config"] || {})
      end
    end
  end

  # node id => its keys of type object or file. Keys of a dynamic node have
  # no declared type: only they themselves can be referenced.
  def object_keys
    @object_keys ||= begin
      instances.each_with_object({}) do |(id, instance), objects|
        spec = @catalog[instance["type"]]
        next if spec.nil? || spec["dynamicOutputs"] || objects.key?(id)

        objects[id] = Array(spec["outputs"]).filter_map do |output|
          output["key"] if output.is_a?(Hash) && OBJECT_TYPES.include?(output["type"])
        end
      end
    end
  end

  def keys_of(spec, config)
    unless spec["dynamicOutputs"]
      return Array(spec["outputs"]).filter_map { |output| output["key"] if output.is_a?(Hash) }
    end

    key_input = Array(spec["inputs"]).find { |input| input.is_a?(Hash) && input["outputKeys"] }
    return [] if key_input.nil?

    keys = config[key_input["key"]]
    keys.is_a?(Array) ? keys.grep(String) : []
  end

  # [id, instance] of the trigger and of every node.
  def instances
    [ [ TRIGGER_ID, @trigger ] ] + @nodes.map { |node| [ node["id"], node ] }
  end

  def add(location, code, message, node_id)
    entry = { location: location, code: code, message: message }
    entry[:nodeId] = node_id if node_id
    @errors << entry
  end
end
