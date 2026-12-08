require "test_helper"

class WorkflowStructureValidatorTest < ActiveSupport::TestCase
  def base_payload
    JSON.parse(Rails.root.join("test/fixtures/workflow_payload.json").read)
  end

  def reaction(id:, type: "discord.send_message")
    {
      "id" => id,
      "type" => type,
      "connectionId" => "0193a6c4-7a01-7b55-8e2c-41d0c9f3b822",
      "config" => { "content" => "x" }
    }
  end

  def condition(id:)
    {
      "id" => id,
      "type" => "core.condition",
      "config" => { "left" => "a", "operator" => "equals", "right" => "b" }
    }
  end

  def assert_invalid(payload, code)
    error = assert_raises(ApiProblem) { WorkflowStructureValidator.validate!(payload) }
    assert_equal 422, error.status
    assert_equal "WORKFLOW_INVALID", error.code
    assert error.errors.any? { |e| e[:code] == code }, "expected #{code}, got #{error.errors.inspect}"
  end

  test "accepts fixture payload" do
    assert WorkflowStructureValidator.validate!(base_payload)
  end

  test "accepts empty nodes and edges" do
    payload = base_payload.merge("nodes" => [], "edges" => [])
    assert WorkflowStructureValidator.validate!(payload)
  end

  test "accepts condition with only one branch" do
    payload = base_payload.merge(
      "nodes" => [ condition(id: "cond_1"), reaction(id: "node_1") ],
      "edges" => [
        { "from" => "trigger", "to" => "cond_1" },
        { "from" => "cond_1", "to" => "node_1", "branch" => "true" }
      ]
    )
    assert WorkflowStructureValidator.validate!(payload)
  end

  test "DUPLICATE_NODE_ID when two nodes share an id" do
    payload = base_payload.merge(
      "nodes" => [ reaction(id: "node_1"), reaction(id: "node_1") ],
      "edges" => [
        { "from" => "trigger", "to" => "node_1" }
      ]
    )
    assert_invalid(payload, "DUPLICATE_NODE_ID")
  end

  test "DUPLICATE_NODE_ID when a node uses trigger id" do
    payload = base_payload.merge(
      "nodes" => [ reaction(id: "trigger") ],
      "edges" => [ { "from" => "trigger", "to" => "trigger" } ]
    )
    assert_invalid(payload, "DUPLICATE_NODE_ID")
  end

  test "UNKNOWN_EDGE_END when from or to is missing" do
    payload = base_payload.merge(
      "nodes" => [ reaction(id: "node_1") ],
      "edges" => [ { "from" => "missing", "to" => "node_1" } ]
    )
    assert_invalid(payload, "UNKNOWN_EDGE_END")

    payload = base_payload.merge(
      "nodes" => [ reaction(id: "node_1") ],
      "edges" => [ { "from" => "trigger", "to" => "missing" } ]
    )
    assert_invalid(payload, "UNKNOWN_EDGE_END")
  end

  test "UNREACHABLE_NODE when not connected to trigger" do
    payload = base_payload.merge(
      "nodes" => [ reaction(id: "node_1"), reaction(id: "node_2") ],
      "edges" => [
        { "from" => "trigger", "to" => "node_1" },
        { "from" => "node_2", "to" => "node_1" }
      ]
    )
    assert_invalid(payload, "UNREACHABLE_NODE")
  end

  test "CYCLE when the graph loops" do
    payload = base_payload.merge(
      "nodes" => [ reaction(id: "node_1"), reaction(id: "node_2") ],
      "edges" => [
        { "from" => "trigger", "to" => "node_1" },
        { "from" => "node_1", "to" => "node_2" },
        { "from" => "node_2", "to" => "node_1" }
      ]
    )
    assert_invalid(payload, "CYCLE")
  end

  test "MERGE when a node has two predecessors" do
    payload = base_payload.merge(
      "nodes" => [ reaction(id: "node_1"), reaction(id: "node_2"), reaction(id: "node_3") ],
      "edges" => [
        { "from" => "trigger", "to" => "node_1" },
        { "from" => "trigger", "to" => "node_2" },
        { "from" => "node_1", "to" => "node_3" },
        { "from" => "node_2", "to" => "node_3" }
      ]
    )
    assert_invalid(payload, "MERGE")
  end

  test "MULTIPLE_SUCCESSORS for a non-condition node" do
    payload = base_payload.merge(
      "nodes" => [ reaction(id: "node_1"), reaction(id: "node_2") ],
      "edges" => [
        { "from" => "trigger", "to" => "node_1" },
        { "from" => "trigger", "to" => "node_2" }
      ]
    )
    assert_invalid(payload, "MULTIPLE_SUCCESSORS")
  end

  test "INVALID_BRANCH when branch is on a non-condition edge" do
    payload = base_payload.merge(
      "nodes" => [ reaction(id: "node_1") ],
      "edges" => [ { "from" => "trigger", "to" => "node_1", "branch" => "true" } ]
    )
    assert_invalid(payload, "INVALID_BRANCH")
  end

  test "INVALID_BRANCH when branch is missing leaving a condition" do
    payload = base_payload.merge(
      "nodes" => [ condition(id: "cond_1"), reaction(id: "node_1") ],
      "edges" => [
        { "from" => "trigger", "to" => "cond_1" },
        { "from" => "cond_1", "to" => "node_1" }
      ]
    )
    assert_invalid(payload, "INVALID_BRANCH")
  end

  test "INVALID_BRANCH when the same branch is used twice" do
    payload = base_payload.merge(
      "nodes" => [ condition(id: "cond_1"), reaction(id: "node_1"), reaction(id: "node_2") ],
      "edges" => [
        { "from" => "trigger", "to" => "cond_1" },
        { "from" => "cond_1", "to" => "node_1", "branch" => "true" },
        { "from" => "cond_1", "to" => "node_2", "branch" => "true" }
      ]
    )
    assert_invalid(payload, "INVALID_BRANCH")
  end

  test "TOO_MANY_CONDITIONS" do
    payload = base_payload.merge(
      "nodes" => [ condition(id: "cond_1"), condition(id: "cond_2") ],
      "edges" => [
        { "from" => "trigger", "to" => "cond_1" },
        { "from" => "trigger", "to" => "cond_2" }
      ]
    )
    error = assert_raises(ApiProblem) { WorkflowStructureValidator.validate!(payload) }
    codes = error.errors.map { |e| e[:code] }
    assert_includes codes, "TOO_MANY_CONDITIONS"
  end

  test "CONDITION_IN_BRANCH" do
    payload = base_payload.merge(
      "nodes" => [ condition(id: "cond_1"), condition(id: "cond_2"), reaction(id: "node_1") ],
      "edges" => [
        { "from" => "trigger", "to" => "cond_1" },
        { "from" => "cond_1", "to" => "cond_2", "branch" => "true" },
        { "from" => "cond_2", "to" => "node_1", "branch" => "true" }
      ]
    )
    assert_invalid(payload, "CONDITION_IN_BRANCH")
  end

  test "returns all structural errors at once" do
    payload = base_payload.merge(
      "nodes" => [ reaction(id: "node_1") ],
      "edges" => [ { "from" => "ghost", "to" => "node_1", "branch" => "false" } ]
    )
    error = assert_raises(ApiProblem) { WorkflowStructureValidator.validate!(payload) }
    codes = error.errors.map { |e| e[:code] }.uniq
    assert_includes codes, "UNKNOWN_EDGE_END"
    assert_includes codes, "INVALID_BRANCH"
    assert_includes codes, "UNREACHABLE_NODE"
  end
end
