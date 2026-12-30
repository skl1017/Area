require "test_helper"

class WorkflowTemplateTest < ActiveSupport::TestCase
  USER = "0193a6c4-0000-7000-8000-000000000001"

  setup { CatalogTestHelper.store_catalog! }

  def definition
    JSON.parse(Rails.root.join("test/fixtures/workflow_payload.json").read).except("name")
  end

  def create_workflow(definition)
    Workflow.create_with_version!(user_id: USER, name: "Critical issue", definition: definition)
  end

  # A catalog where the given input of a node is secret.
  def catalog_with_secret(type, key)
    catalog = CatalogTestHelper.catalog_with(hash: CatalogTestHelper::HASH_B)
    node = catalog["services"].flat_map { |service| service["nodes"] }.find { |n| n["type"] == type }
    node["inputs"].find { |input| input["key"] == key }["secret"] = true
    catalog
  end

  test "keeps the graph, the config and the layout, and no connection" do
    source = definition
    source["trigger"]["position"] = { "x" => 1, "y" => 2.5 }

    assert_equal(
      {
        "format" => "area.workflow-template",
        "formatVersion" => 1,
        "name" => "Critical issue",
        "trigger" => {
          "type" => "github.issue_opened",
          "config" => { "repo" => "acme/api" },
          "position" => { "x" => 1, "y" => 2.5 }
        },
        "nodes" => [
          {
            "id" => "node_1",
            "type" => "discord.send_message",
            "config" => { "content" => "New issue: {{ trigger.title }}" }
          }
        ],
        "edges" => [ { "from" => "trigger", "to" => "node_1" } ]
      },
      WorkflowTemplate.export(create_workflow(source))
    )
  end

  test "keeps the branches of a condition" do
    source = definition
    source["nodes"].unshift(
      "id" => "cond_1", "type" => "core.condition",
      "config" => { "left" => "{{ trigger.title }}", "operator" => "contains", "right" => "bug" }
    )
    source["edges"] = [
      { "from" => "trigger", "to" => "cond_1" },
      { "from" => "cond_1", "to" => "node_1", "branch" => "true" }
    ]

    assert_equal source["edges"], WorkflowTemplate.export(create_workflow(source))["edges"]
  end

  test "leaves out an input the served catalog marks secret" do
    workflow = create_workflow(definition)
    CatalogTestHelper.store_catalog!(
      hash: CatalogTestHelper::HASH_B, at: Time.utc(2026, 12, 11),
      catalog: catalog_with_secret("discord.send_message", "content")
    )

    template = WorkflowTemplate.export(workflow.reload)
    assert_equal({}, template["nodes"][0]["config"])
    assert_equal({ "repo" => "acme/api" }, template["trigger"]["config"])
  end

  test "leaves out anything the format or the catalog does not declare" do
    workflow = create_workflow(definition)
    source = definition
    source["trigger"].merge!("accessToken" => "leak-1", "config" => { "repo" => "acme/api", "token" => "leak-2" })
    source["nodes"][0]["owner"] = "leak-3"
    source["edges"][0]["note"] = "leak-4"
    workflow.workflow_versions.create!(version: 2, definition: source)
    workflow.update!(active_version: 2)

    assert_no_match(/leak/, WorkflowTemplate.export(workflow).to_json)
  end

  test "refuses a workflow that needs an update" do
    workflow = create_workflow(definition)
    CatalogTestHelper.store_catalog!(
      hash: CatalogTestHelper::HASH_B, at: Time.utc(2026, 12, 11),
      catalog: CatalogTestHelper.catalog_with(hash: CatalogTestHelper::HASH_B, remove: [ "discord.send_message" ])
    )

    error = assert_raises(ApiProblem) { WorkflowTemplate.export(workflow.reload) }
    assert_equal "WORKFLOW_NEEDS_UPDATE", error.code
  end

  test "refuses to export without a catalog" do
    workflow = create_workflow(definition)
    CatalogSnapshot.delete_all

    error = assert_raises(ApiProblem) { WorkflowTemplate.export(workflow) }
    assert_equal "CATALOG_UNAVAILABLE", error.code
  end
end
