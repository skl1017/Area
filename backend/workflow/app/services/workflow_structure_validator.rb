# Structural graph rules at save time (T046). Catalog, config and templates:
# WorkflowCatalogValidator; both run through WorkflowValidator.
class WorkflowStructureValidator
  TRIGGER_ID = "trigger"
  CONDITION_TYPE = "core.condition"

  def self.validate!(body)
    new(body).validate!
  end

  def self.errors(body)
    new(body).errors
  end

  def initialize(body)
    @body = body
    @nodes = body["nodes"] || []
    @edges = body["edges"] || []
    @errors = []
  end

  def validate!
    raise ApiProblem.workflow_invalid(errors) if errors.any?

    true
  end

  def errors
    return @errors if @checked

    @checked = true
    check_duplicate_node_ids
    check_unknown_edge_ends
    check_unreachable_nodes
    check_cycles
    check_merges
    check_multiple_successors
    check_invalid_branches
    check_too_many_conditions
    check_condition_in_branch
    @errors
  end

  private

  def condition?(node_id)
    node_by_id(node_id)&.fetch("type", nil) == CONDITION_TYPE
  end

  def node_by_id(id)
    return nil if id == TRIGGER_ID

    @nodes.find { |n| n["id"] == id }
  end

  def known_ids
    @known_ids ||= @nodes.map { |n| n["id"] }.to_set
  end

  def all_vertex_ids
    @all_vertex_ids ||= known_ids + [ TRIGGER_ID ]
  end

  def outgoing
    @outgoing ||= @edges.group_by { |e| e["from"] }
  end

  def incoming
    @incoming ||= @edges.group_by { |e| e["to"] }
  end

  def reachable_from_trigger
    @reachable_from_trigger ||= begin
      visited = Set.new([ TRIGGER_ID ])
      queue = [ TRIGGER_ID ]
      until queue.empty?
        current = queue.shift
        (outgoing[current] || []).each do |edge|
          to = edge["to"]
          next if visited.include?(to)

          visited.add(to)
          queue.push(to)
        end
      end
      visited
    end
  end

  def check_duplicate_node_ids
    seen = {}
    @nodes.each_with_index do |node, index|
      id = node["id"]
      if id == TRIGGER_ID
        @errors << error(
          location: "body.nodes[#{index}].id",
          code: "DUPLICATE_NODE_ID",
          message: "node id is reserved for the trigger",
          nodeId: id
        )
        next
      end

      if seen.key?(id)
        @errors << error(
          location: "body.nodes[#{index}].id",
          code: "DUPLICATE_NODE_ID",
          message: "duplicate node id",
          nodeId: id
        )
      else
        seen[id] = index
      end
    end
  end

  def check_unknown_edge_ends
    @edges.each_with_index do |edge, index|
      from = edge["from"]
      to = edge["to"]
      unless all_vertex_ids.include?(from)
        @errors << error(
          location: "body.edges[#{index}].from",
          code: "UNKNOWN_EDGE_END",
          message: "unknown edge source"
        )
      end
      unless known_ids.include?(to)
        @errors << error(
          location: "body.edges[#{index}].to",
          code: "UNKNOWN_EDGE_END",
          message: "unknown edge target"
        )
      end
    end
  end

  def check_unreachable_nodes
    @nodes.each_with_index do |node, index|
      next if reachable_from_trigger.include?(node["id"])

      @errors << error(
        location: "body.nodes[#{index}].id",
        code: "UNREACHABLE_NODE",
        message: "node is not connected to the trigger",
        nodeId: node["id"]
      )
    end
  end

  def check_cycles
    visiting = Set.new
    visited = Set.new
    on_cycle = Set.new

    detect = lambda do |vertex|
      return if visited.include?(vertex)
      if visiting.include?(vertex)
        on_cycle.add(vertex)
        return
      end

      visiting.add(vertex)
      (outgoing[vertex] || []).each { |e| detect.call(e["to"]) }
      visiting.delete(vertex)
      visited.add(vertex)
    end

    all_vertex_ids.each { |v| detect.call(v) }
    return if on_cycle.empty?

    @nodes.each_with_index do |node, index|
      next unless on_cycle.include?(node["id"])

      @errors << error(
        location: "body.nodes[#{index}].id",
        code: "CYCLE",
        message: "the graph has a cycle",
        nodeId: node["id"]
      )
      return
    end

    @errors << error(location: "body.edges", code: "CYCLE", message: "the graph has a cycle")
  end

  def check_merges
    incoming.each do |to, edges|
      next if edges.length <= 1
      next unless known_ids.include?(to)

      index = @nodes.index { |n| n["id"] == to }
      @errors << error(
        location: index ? "body.nodes[#{index}].id" : "body.edges",
        code: "MERGE",
        message: "node has more than one predecessor",
        nodeId: to
      )
    end
  end

  def check_multiple_successors
    outgoing.each do |from, edges|
      next if condition?(from)
      next if edges.length <= 1

      if from == TRIGGER_ID
        @errors << error(
          location: "body.edges",
          code: "MULTIPLE_SUCCESSORS",
          message: "a non-condition node has more than one successor"
        )
      else
        index = @nodes.index { |n| n["id"] == from }
        @errors << error(
          location: index ? "body.nodes[#{index}].id" : "body.edges",
          code: "MULTIPLE_SUCCESSORS",
          message: "a non-condition node has more than one successor",
          nodeId: from
        )
      end
    end
  end

  def check_invalid_branches
    @edges.each_with_index do |edge, index|
      from = edge["from"]
      branch = edge["branch"]
      from_condition = condition?(from)

      if branch.present? && !from_condition
        @errors << error(
          location: "body.edges[#{index}].branch",
          code: "INVALID_BRANCH",
          message: "branch is only allowed on edges leaving a condition"
        )
      end

      if from_condition && branch.blank?
        @errors << error(
          location: "body.edges[#{index}].branch",
          code: "INVALID_BRANCH",
          message: "branch is required on edges leaving a condition"
        )
      end
    end

    outgoing.each do |from, edges|
      next unless condition?(from)

      branches = edges.filter_map { |e| e["branch"] }
      %w[true false].each do |expected|
        next if branches.count(expected) <= 1

        idx = @edges.index { |e| e["from"] == from && e["branch"] == expected }
        @errors << error(
          location: idx ? "body.edges[#{idx}].branch" : "body.edges",
          code: "INVALID_BRANCH",
          message: "duplicate branch on condition",
          nodeId: from == TRIGGER_ID ? nil : from
        )
      end
    end
  end

  def check_too_many_conditions
    conditions = @nodes.each_with_index.select { |node, _| node["type"] == CONDITION_TYPE }
    return if conditions.length <= 1

    conditions.drop(1).each do |node, index|
      @errors << error(
        location: "body.nodes[#{index}].id",
        code: "TOO_MANY_CONDITIONS",
        message: "more than one condition is not allowed",
        nodeId: node["id"]
      )
    end
  end

  def check_condition_in_branch
    condition_ids = @nodes.filter_map { |n| n["id"] if n["type"] == CONDITION_TYPE }
    return if condition_ids.length < 2

    descendants_of_condition = {}
    condition_ids.each do |cond_id|
      descendants_of_condition[cond_id] = descendants_below(cond_id)
    end

    condition_ids.combination(2).each do |a, b|
      if descendants_of_condition[a].include?(b)
        index = @nodes.index { |n| n["id"] == b }
        @errors << error(
          location: "body.nodes[#{index}].id",
          code: "CONDITION_IN_BRANCH",
          message: "a condition cannot be placed inside a condition branch",
          nodeId: b
        )
      elsif descendants_of_condition[b].include?(a)
        index = @nodes.index { |n| n["id"] == a }
        @errors << error(
          location: "body.nodes[#{index}].id",
          code: "CONDITION_IN_BRANCH",
          message: "a condition cannot be placed inside a condition branch",
          nodeId: a
        )
      end
    end
  end

  def descendants_below(start_id)
    result = Set.new
    queue = [ start_id ]
    until queue.empty?
      current = queue.shift
      (outgoing[current] || []).each do |edge|
        to = edge["to"]
        next if to == TRIGGER_ID || result.include?(to)

        result.add(to)
        queue.push(to)
      end
    end
    result
  end

  def error(location:, code:, message:, nodeId: nil)
    entry = { location: location, code: code, message: message }
    entry[:nodeId] = nodeId if nodeId
    entry
  end
end
