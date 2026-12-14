require "test_helper"

class WorkflowCatalogValidatorTest < ActiveSupport::TestCase
  include CatalogTestHelper

  def catalog
    @catalog ||= announced["data"]["catalog"]
  end

  def definition(nodes: [ send_message("node_1", "{{ trigger.title }}") ], edges: nil, trigger_config: { "repo" => "acme/api" })
    edges ||= nodes.each_with_index.map do |node, i|
      { "from" => i.zero? ? "trigger" : nodes[i - 1]["id"], "to" => node["id"] }
    end
    {
      "trigger" => { "type" => "github.issue_opened", "config" => trigger_config },
      "nodes" => nodes,
      "edges" => edges
    }
  end

  def send_message(id, content)
    { "id" => id, "type" => "discord.send_message", "config" => { "content" => content } }
  end

  def node(id, type, config)
    { "id" => id, "type" => type, "config" => config }
  end

  def errors(definition)
    WorkflowCatalogValidator.errors(definition, catalog)
  end

  def codes(definition)
    errors(definition).map { |e| e[:code] }
  end

  test "accepts a valid definition" do
    assert_empty errors(definition)
  end

  test "UNKNOWN_NODE_TYPE on the trigger and on a node, without config errors" do
    d = definition(nodes: [ node("node_1", "slack.post", { "anything" => 1 }) ])
    d["trigger"]["type"] = "gitlab.push"
    assert_equal [
      { location: "body.trigger.type", code: "UNKNOWN_NODE_TYPE", message: "gitlab.push is not in the catalog" },
      { location: "body.nodes[0].type", code: "UNKNOWN_NODE_TYPE", message: "slack.post is not in the catalog", nodeId: "node_1" }
    ], errors(d)
  end

  test "NOT_A_TRIGGER and TRIGGER_IN_NODES" do
    d = definition(nodes: [ node("node_1", "github.issue_opened", { "repo" => "acme/api" }) ])
    d["trigger"] = { "type" => "discord.send_message", "config" => { "content" => "x" } }
    assert_equal %w[NOT_A_TRIGGER TRIGGER_IN_NODES], codes(d)
  end

  test "MISSING_INPUT for an absent or null required input, not for an optional one" do
    d = definition(trigger_config: {}, nodes: [ node("node_1", "github.create_issue", { "repo" => nil, "title" => "t" }) ])
    assert_equal [
      [ "body.trigger.config.repo", "MISSING_INPUT" ],
      [ "body.nodes[0].config.repo", "MISSING_INPUT" ]
    ], errors(d).map { |e| [ e[:location], e[:code] ] }
  end

  test "UNKNOWN_INPUT for a key the node does not declare" do
    d = definition(nodes: [ node("node_1", "discord.send_message", { "content" => "x", "channel" => "1" }) ])
    assert_equal [ [ "body.nodes[0].config.channel", "UNKNOWN_INPUT" ] ], errors(d).map { |e| [ e[:location], e[:code] ] }
  end

  test "INVALID_INPUT_TYPE by declared type" do
    d = definition(nodes: [
      node("node_1", "github.create_issue", { "repo" => 1, "title" => "t", "milestone" => true, "labels" => "bug" })
    ])
    assert_equal [
      [ "body.nodes[0].config.repo", "must be of type string" ],
      [ "body.nodes[0].config.milestone", "must be of type number" ],
      [ "body.nodes[0].config.labels", "must be of type array" ]
    ], errors(d).map { |e| [ e[:location], e[:message] ] }
    assert errors(d).all? { |e| e[:code] == "INVALID_INPUT_TYPE" }
  end

  test "accepts literal values of the declared types" do
    d = definition(nodes: [
      node("node_1", "github.create_issue", { "repo" => "a/b", "title" => "t", "milestone" => 3.5, "labels" => [ "bug" ] })
    ])
    assert_empty errors(d)
  end

  test "INVALID_INPUT_TYPE for a value out of the fixed options" do
    d = definition(nodes: [ node("cond", "core.condition", { "left" => "a", "operator" => "equals", "right" => "b" }) ])
    error = errors(d).sole
    assert_equal "INVALID_INPUT_TYPE", error[:code]
    assert_equal "must be one of eq, neq, contains, gt, lt, exists", error[:message]
  end

  test "INVALID_INPUT_TYPE when a string does not match the catalog pattern" do
    [ "acme", "acme/", "/api", "acme/api/extra", "https://github.com/acme/api" ].each do |repo|
      d = definition(trigger_config: { "repo" => repo })
      error = errors(d).sole
      assert_equal "INVALID_INPUT_TYPE", error[:code], repo
      assert_equal "body.trigger.config.repo", error[:location], repo
      assert_match(/must match/, error[:message], repo)
    end
    assert_empty errors(definition(trigger_config: { "repo" => "acme/api" }))
  end

  test "INVALID_INPUT_TYPE when the output keys are not unique identifiers" do
    [ [ "a", 1 ], [ "a.b" ], [ "" ], [ "customer name" ], [ "a", "a" ], "a" ].each do |fields|
      d = definition(nodes: [ node("ext", "ai.extract", { "text" => "x", "fields" => fields }) ])
      assert_equal [ [ "body.nodes[0].config.fields", "INVALID_INPUT_TYPE" ] ],
                   errors(d).map { |e| [ e[:location], e[:code] ] }, fields.inspect
    end
  end

  test "a literal string of a templatable input is checked as the Worker fits it" do
    accepted = [ "42", " 3.5 ", "-1e3", "" ]
    accepted.each do |milestone|
      d = definition(nodes: [ node("node_1", "github.create_issue", { "repo" => "a/b", "title" => "t", "milestone" => milestone }) ])
      assert_empty errors(d), milestone.inspect
    end
    [ "abc", "12abc", "0x10" ].each do |milestone|
      d = definition(nodes: [ node("node_1", "github.create_issue", { "repo" => "a/b", "title" => "t", "milestone" => milestone }) ])
      assert_equal [ "INVALID_INPUT_TYPE" ], codes(d), milestone.inspect
    end
  end

  test "a path below an object output can be referenced, not below another type" do
    assert_empty errors(definition(nodes: [ send_message("node_1", "by {{ trigger.author.login }}") ]))

    [ "{{ trigger.title.length }}", "{{ trigger.ghost.login }}", "{{ trigger.author }}x{{ trigger.labels.first }}" ].each do |content|
      d = definition(nodes: [ send_message("node_1", content) ])
      assert_equal [ "TEMPLATE_UNKNOWN_KEY" ], codes(d), content
    end
  end

  test "keys of a dynamic node have no type: no path below them" do
    nodes = [
      node("ext", "ai.extract", { "text" => "x", "fields" => [ "customer" ] }),
      send_message("out", "{{ ext.customer.name }}")
    ]
    assert_equal [ "TEMPLATE_UNKNOWN_KEY" ], codes(definition(nodes: nodes))
  end

  test "NOT_TEMPLATABLE for a reference in a non-templatable input" do
    d = definition(trigger_config: { "repo" => "{{ trigger.title }}" })
    assert_equal [ [ "body.trigger.config.repo", "NOT_TEMPLATABLE" ] ], errors(d).map { |e| [ e[:location], e[:code] ] }
  end

  test "TEMPLATE_SYNTAX for an expression" do
    d = definition(nodes: [ send_message("node_1", "{{ trigger.number + 1 }}") ])
    assert_equal [ "TEMPLATE_SYNTAX" ], codes(d)
  end

  test "TEMPLATE_NOT_ANCESTOR for itself, a descendant, a sibling branch and an unknown node" do
    d = definition(
      nodes: [
        node("cond", "core.condition", { "left" => "{{ trigger.title }}", "operator" => "exists" }),
        send_message("yes", "{{ no.messageId }}"),
        send_message("no", "{{ no.messageId }}"),
        send_message("after", "{{ ghost.x }}")
      ],
      edges: [
        { "from" => "trigger", "to" => "cond" },
        { "from" => "cond", "to" => "yes", "branch" => "true" },
        { "from" => "cond", "to" => "no", "branch" => "false" },
        { "from" => "no", "to" => "after" }
      ]
    )
    d["nodes"] << node("first", "github.create_issue", { "repo" => "a/b", "title" => "{{ after.messageId }}" })
    d["edges"] << { "from" => "after", "to" => "first" }
    found = errors(d).map { |e| [ e[:nodeId], e[:code], e[:message] ] }
    assert_equal [
      [ "yes", "TEMPLATE_NOT_ANCESTOR", "no is not an ancestor of yes" ],
      [ "no", "TEMPLATE_NOT_ANCESTOR", "no is not an ancestor of no" ],
      [ "after", "TEMPLATE_NOT_ANCESTOR", "ghost is not an ancestor of after" ]
    ], found
  end

  test "references to every ancestor are accepted, the condition result included" do
    d = definition(nodes: [
      node("issue", "github.create_issue", { "repo" => "a/b", "title" => "{{ trigger.title }}", "milestone" => "{{ trigger.number }}" }),
      node("cond", "core.condition", { "left" => "{{ issue.url }}", "operator" => "exists" }),
      send_message("node_1", "{{ trigger.number }} {{ issue.number }} {{ cond.result }}")
    ])
    d["edges"][2]["branch"] = "true"
    assert_empty errors(d)
  end

  test "TEMPLATE_UNKNOWN_KEY for a key the ancestor does not publish" do
    d = definition(nodes: [ send_message("node_1", "{{ trigger.body }}") ])
    error = errors(d).sole
    assert_equal "TEMPLATE_UNKNOWN_KEY", error[:code]
    assert_equal "body.nodes[0].config.content", error[:location]
  end

  test "a dynamic node publishes the keys listed in the config of its instance" do
    nodes = [
      node("ext", "ai.extract", { "text" => "{{ trigger.title }}", "fields" => [ "customer" ] }),
      send_message("ok", "{{ ext.customer }}")
    ]
    assert_empty errors(definition(nodes: nodes))

    nodes[1] = send_message("ko", "{{ ext.priority }}")
    assert_equal [ "TEMPLATE_UNKNOWN_KEY" ], codes(definition(nodes: nodes))
  end

  test "keys declared by another instance of the same dynamic node do not count" do
    nodes = [
      node("a", "ai.extract", { "text" => "x", "fields" => [ "customer" ] }),
      node("b", "ai.extract", { "text" => "x", "fields" => [ "priority" ] }),
      send_message("out", "{{ a.priority }}")
    ]
    assert_equal [ "TEMPLATE_UNKNOWN_KEY" ], codes(definition(nodes: nodes))
  end

  test "values nested in an object are data, not templates" do
    d = definition(nodes: [
      node("node_1", "github.create_issue", { "repo" => "a/b", "title" => "t", "labels" => [ "{{ x" ] })
    ])
    assert_empty errors(d)
  end
end
