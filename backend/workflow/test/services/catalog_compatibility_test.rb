require "test_helper"

class CatalogCompatibilityTest < ActiveSupport::TestCase
  include CatalogTestHelper

  DEFINITION = {
    "trigger" => { "type" => "github.issue_opened", "config" => {} },
    "nodes" => [ { "id" => "node_1", "type" => "github.create_issue", "config" => {} } ],
    "edges" => [ { "from" => "trigger", "to" => "node_1" } ]
  }.freeze

  def index(**changes)
    CatalogCompatibility.node_index(catalog_with(**changes))
  end

  def breaking(baseline, current)
    CatalogCompatibility.breaking_changes(DEFINITION, baseline, current)
  end

  test "node_index lists every node of every service" do
    assert_equal(
      {
        "ai.extract" => { "kind" => "reaction", "version" => 1 },
        "core.condition" => { "kind" => "condition", "version" => 1 },
        "discord.send_message" => { "kind" => "reaction", "version" => 1 },
        "github.create_issue" => { "kind" => "reaction", "version" => 1 },
        "github.issue_opened" => { "kind" => "trigger", "version" => 1 }
      },
      index
    )
  end

  test "node_types lists the trigger and the nodes once" do
    definition = DEFINITION.merge("nodes" => DEFINITION["nodes"] * 2)
    assert_equal %w[github.issue_opened github.create_issue], CatalogCompatibility.node_types(definition)
  end

  test "node_types tolerates a malformed definition" do
    assert_empty CatalogCompatibility.node_types([])
    assert_empty CatalogCompatibility.node_types({ "trigger" => "x", "nodes" => "y" })
    assert_equal %w[a.b], CatalogCompatibility.node_types({ "trigger" => nil, "nodes" => [ 1, { "type" => "a.b" } ] })
  end

  test "the same versions are compatible" do
    assert_empty breaking(index, index)
  end

  test "a changed version of a used node is breaking" do
    assert_equal(
      [ { nodeType: "github.create_issue", reason: "VERSION_CHANGED" } ],
      breaking(index, index(versions: { "github.create_issue" => 2 }))
    )
  end

  test "a version going back is breaking too" do
    assert_equal(
      [ { nodeType: "github.issue_opened", reason: "VERSION_CHANGED" } ],
      breaking(index(versions: { "github.issue_opened" => 2 }), index)
    )
  end

  test "a removed node is breaking" do
    assert_equal(
      [ { nodeType: "github.issue_opened", reason: "NODE_REMOVED" } ],
      breaking(index, index(remove: [ "github.issue_opened" ]))
    )
  end

  test "a changed kind is breaking" do
    assert_equal(
      [ { nodeType: "github.create_issue", reason: "KIND_CHANGED" } ],
      breaking(index, index(kinds: { "github.create_issue" => "trigger" }))
    )
  end

  test "a node the workflow does not use is ignored" do
    assert_empty breaking(index, index(versions: { "core.condition" => 2 }))
  end

  test "without a baseline, only a removed node is detected" do
    assert_empty breaking(nil, index(versions: { "github.create_issue" => 2 }))
    assert_equal(
      [ { nodeType: "github.create_issue", reason: "NODE_REMOVED" } ],
      breaking(nil, index(remove: [ "github.create_issue" ]))
    )
  end
end
