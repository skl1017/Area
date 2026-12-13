require "test_helper"

class WorkflowStalenessTest < ActiveSupport::TestCase
  include CatalogTestHelper

  USER = "0193a6c4-0000-7000-8000-000000000001"
  T0 = Time.utc(2026, 12, 10, 10)

  CONFIGS = {
    "github.create_issue" => { "repo" => "acme/api", "title" => "{{ trigger.title }}" },
    "core.condition" => { "left" => "{{ trigger.title }}", "operator" => "exists" }
  }.freeze

  def definition(reaction: "github.create_issue")
    {
      "trigger" => { "type" => "github.issue_opened", "config" => { "repo" => "acme/api" } },
      "nodes" => [ { "id" => "node_1", "type" => reaction, "config" => CONFIGS.fetch(reaction) } ],
      "edges" => [ { "from" => "trigger", "to" => "node_1" } ]
    }
  end

  def create_workflow!(definition: self.definition)
    Workflow.create_with_version!(user_id: USER, name: "W", definition: definition)
  end

  # A version saved before T049, when no catalog was required.
  def legacy_workflow!
    workflow = Workflow.create!(user_id: USER, name: "W", active_version: 1, enabled: false, status: "ready")
    workflow.workflow_versions.create!(version: 1, definition: definition, catalog_hash: nil)
    workflow
  end

  test "a version change marks needs_update the workflows using the node, and only them" do
    store_catalog!(hash: HASH_A, at: T0)
    affected = create_workflow!
    untouched = create_workflow!(definition: definition(reaction: "core.condition"))
    assert_equal HASH_A, affected.latest_version_record.catalog_hash

    assert store_catalog!(
      hash: HASH_B, at: T0 + 1.minute,
      catalog: catalog_with(hash: HASH_B, versions: { "github.create_issue" => 2 })
    )

    assert_equal "needs_update", affected.reload.status
    assert_equal "ready", untouched.reload.status
  end

  test "a compatible new catalog marks nothing" do
    store_catalog!(hash: HASH_A, at: T0)
    workflow = create_workflow!

    store_catalog!(hash: HASH_B, at: T0 + 1.minute, catalog: catalog_with(hash: HASH_B))

    assert_equal "ready", workflow.reload.status
  end

  test "a removed node marks needs_update" do
    store_catalog!(hash: HASH_A, at: T0)
    workflow = create_workflow!

    store_catalog!(
      hash: HASH_B, at: T0 + 1.minute,
      catalog: catalog_with(hash: HASH_B, remove: [ "github.issue_opened" ])
    )

    assert_equal "needs_update", workflow.reload.status
  end

  test "a hash already stored marks nothing" do
    store_catalog!(hash: HASH_A, at: T0)
    workflow = create_workflow!

    changed = catalog_with(hash: HASH_A, versions: { "github.create_issue" => 2 })
    assert_not store_catalog!(hash: HASH_A, at: T0 + 1.minute, catalog: changed)

    assert_equal "ready", workflow.reload.status
  end

  test "a catalog announced earlier than the one served marks nothing" do
    store_catalog!(hash: HASH_A, at: T0)
    workflow = create_workflow!

    assert store_catalog!(
      hash: HASH_B, at: T0 - 1.minute,
      catalog: catalog_with(hash: HASH_B, versions: { "github.create_issue" => 2 })
    )

    assert_equal HASH_A, CatalogSnapshot.current_hash
    assert_equal "ready", workflow.reload.status
  end

  test "a deleted workflow is not marked" do
    store_catalog!(hash: HASH_A, at: T0)
    workflow = create_workflow!
    workflow.soft_delete!

    store_catalog!(
      hash: HASH_B, at: T0 + 1.minute,
      catalog: catalog_with(hash: HASH_B, versions: { "github.create_issue" => 2 })
    )

    assert_equal "ready", workflow.reload.status
  end

  test "a version saved before any catalog is compared with the catalog served before" do
    workflow = legacy_workflow!
    assert_nil workflow.latest_version_record.catalog_hash

    store_catalog!(hash: HASH_A, at: T0)
    assert_equal "ready", workflow.reload.status

    store_catalog!(
      hash: HASH_B, at: T0 + 1.minute,
      catalog: catalog_with(hash: HASH_B, versions: { "github.create_issue" => 2 })
    )
    assert_equal "needs_update", workflow.reload.status
  end

  test "the active version is the one compared" do
    store_catalog!(hash: HASH_A, at: T0)
    workflow = create_workflow!(definition: definition(reaction: "core.condition"))
    workflow.save_new_version!(name: "W", definition: definition)

    store_catalog!(
      hash: HASH_B, at: T0 + 1.minute,
      catalog: catalog_with(hash: HASH_B, versions: { "github.create_issue" => 2 })
    )

    assert_equal "needs_update", workflow.reload.status
  end

  test "saving a new version clears needs_update and records the catalog served" do
    store_catalog!(hash: HASH_A, at: T0)
    workflow = create_workflow!
    store_catalog!(
      hash: HASH_B, at: T0 + 1.minute,
      catalog: catalog_with(hash: HASH_B, versions: { "github.create_issue" => 2 })
    )
    assert_equal "needs_update", workflow.reload.status

    workflow.save_new_version!(name: "W", definition: definition)

    assert_equal "ready", workflow.status
    assert_equal HASH_B, workflow.latest_version_record.catalog_hash
  end

  test "a version with a node the catalog served does not have is refused, and needs_update stays" do
    store_catalog!(hash: HASH_A, at: T0)
    workflow = create_workflow!
    store_catalog!(
      hash: HASH_B, at: T0 + 1.minute,
      catalog: catalog_with(hash: HASH_B, remove: [ "github.create_issue" ])
    )
    assert_equal "needs_update", workflow.reload.status

    error = assert_raises(ApiProblem) { workflow.save_new_version!(name: "W", definition: definition) }
    assert_equal "UNKNOWN_NODE_TYPE", error.errors.sole[:code]
    assert_equal 1, workflow.reload.active_version
    assert_equal "needs_update", workflow.status

    workflow.save_new_version!(name: "W", definition: definition(reaction: "core.condition"))
    assert_equal "ready", workflow.status
  end

  test "no version is saved before the first catalog" do
    error = assert_raises(ApiProblem) { create_workflow! }
    assert_equal "CATALOG_UNAVAILABLE", error.code
    assert_equal 0, Workflow.count
  end

  test "a malformed stored definition does not block the catalog" do
    store_catalog!(hash: HASH_A, at: T0)
    workflow = create_workflow!
    WorkflowVersion.where(workflow_id: workflow.id).update_all(definition: { "trigger" => "x", "nodes" => "y" })
    other = create_workflow!

    assert store_catalog!(
      hash: HASH_B, at: T0 + 1.minute,
      catalog: catalog_with(hash: HASH_B, versions: { "github.create_issue" => 2 })
    )

    assert_equal "ready", workflow.reload.status
    assert_equal "needs_update", other.reload.status
  end

  test "a failed marking stores no catalog, so the announcement is retried" do
    store_catalog!(hash: HASH_A, at: T0)
    workflow = create_workflow!
    changed = catalog_with(hash: HASH_B, versions: { "github.create_issue" => 2 })

    original_mark = WorkflowStaleness.method(:mark!)
    WorkflowStaleness.define_singleton_method(:mark!) { |*, **| raise ActiveRecord::ConnectionFailed, "down" }
    begin
      assert_raises(ActiveRecord::ConnectionFailed) do
        store_catalog!(hash: HASH_B, at: T0 + 1.minute, catalog: changed)
      end
    ensure
      WorkflowStaleness.define_singleton_method(:mark!, original_mark)
    end
    assert_equal HASH_A, CatalogSnapshot.current_hash
    assert_equal "ready", workflow.reload.status

    assert store_catalog!(hash: HASH_B, at: T0 + 1.minute, catalog: changed)
    assert_equal "needs_update", workflow.reload.status
  end
end
