require "test_helper"

class WorkflowsControllerTest < ActionDispatch::IntegrationTest
  USER_A = "0193a6c4-0000-7000-8000-000000000001"
  USER_B = "0193a6c4-0000-7000-8000-000000000002"

  setup do
    CatalogTestHelper.store_catalog!
  end

  def sample_payload
    JSON.parse(Rails.root.join("test/fixtures/workflow_payload.json").read)
  end

  def post_workflow(payload)
    post "/api/v1/workflows",
         params: payload.to_json,
         headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
  end

  test "index requires authentication" do
    get "/api/v1/workflows"
    assert_response :unauthorized
    assert_equal "application/problem+json", response.media_type
  end

  test "create show update delete workflow" do
    post "/api/v1/workflows",
         params: sample_payload.to_json,
         headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    assert_response :created
    assert_response_schema_confirm
    location = response.headers["Location"]
    workflow_id = JSON.parse(response.body)["id"]

    get "/api/v1/workflows/#{workflow_id}", headers: auth_headers(sub: USER_A)
    assert_response :success
    assert_response_schema_confirm
    assert_equal 1, JSON.parse(response.body)["version"]

    put "/api/v1/workflows/#{workflow_id}",
        params: sample_payload.merge("name" => "Renamed").to_json,
        headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    assert_response :success
    assert_equal 2, JSON.parse(response.body)["version"]

    delete "/api/v1/workflows/#{workflow_id}", headers: auth_headers(sub: USER_A)
    assert_response :no_content

    get "/api/v1/workflows/#{workflow_id}", headers: auth_headers(sub: USER_A)
    assert_response :not_found
  end

  test "another user gets 404" do
    post "/api/v1/workflows",
         params: sample_payload.to_json,
         headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    workflow_id = JSON.parse(response.body)["id"]

    get "/api/v1/workflows/#{workflow_id}", headers: auth_headers(sub: USER_B)
    assert_response :not_found
  end

  test "export gives a template without any connection or owner" do
    post_workflow(sample_payload)
    workflow_id = JSON.parse(response.body)["id"]

    get "/api/v1/workflows/#{workflow_id}/export", headers: auth_headers(sub: USER_A)
    assert_response :success
    assert_response_schema_confirm
    assert_equal "area.workflow-template", JSON.parse(response.body)["format"]
    assert_match(/,\n  "signature": "\h{64}"\n\}\z/, response.body)
    assert_no_match(/connectionId/, response.body)
    [ workflow_id, USER_A, *sample_payload.to_json.scan(/"connectionId":"([^"]+)"/).flatten ].each do |id|
      assert_not_includes response.body, id
    end
  end

  test "export requires authentication and the owner" do
    post_workflow(sample_payload)
    path = "/api/v1/workflows/#{JSON.parse(response.body)["id"]}/export"

    get path
    assert_response :unauthorized
    get path, headers: auth_headers(sub: USER_B)
    assert_response :not_found
  end

  def export_file(payload = sample_payload)
    post_workflow(payload)
    get "/api/v1/workflows/#{JSON.parse(response.body)["id"]}/export", headers: auth_headers(sub: USER_A)
    response.body.b
  end

  # The importer's own connections, by service.
  def importer_connections
    { "github" => "0193a6c4-9999-7000-8000-000000000001", "discord" => "0193a6c4-9999-7000-8000-000000000002" }
  end

  def import_file(file, connections: importer_connections, user: USER_B)
    post "/api/v1/workflows/import?#{{ connections: connections }.to_query}",
         params: file,
         headers: auth_headers(sub: user).merge("Content-Type" => "application/octet-stream")
  end

  def assert_import_refused(code)
    assert_response :unprocessable_entity
    assert_equal "application/problem+json", response.media_type
    assert_equal code, JSON.parse(response.body)["code"]
    assert_equal 0, Workflow.owned_by(USER_B).count
  end

  test "another user imports an exported file with their own connections, disabled" do
    import_file(export_file)

    assert_response :created
    assert_response_schema_confirm(201)
    body = JSON.parse(response.body)
    assert_equal "Critical issue", body["name"]
    assert_equal false, body["enabled"]
    assert_equal importer_connections["github"], body["trigger"]["connectionId"]
    assert_equal importer_connections["discord"], body["nodes"][0]["connectionId"]
    assert_equal "/api/v1/workflows/#{body["id"]}", response.headers["Location"]
    assert_equal USER_B, Workflow.find(body["id"]).user_id
  end

  test "a file with non ASCII text survives the round trip" do
    payload = sample_payload.merge("name" => "Été → 日報")
    import_file(export_file(payload))

    assert_response :created
    assert_equal "Été → 日報", JSON.parse(response.body)["name"]
  end

  test "any changed byte is refused and nothing is created" do
    file = export_file
    # In the content, in the signature and in the closing brace.
    [ file.index("acme"), file.index("signature") + 15, file.bytesize - 1 ].each do |offset|
      tampered = file.dup
      tampered.setbyte(offset, tampered.getbyte(offset) ^ 1)
      import_file(tampered)
      assert_import_refused("TEMPLATE_SIGNATURE_INVALID")
    end
    [ "#{file}\n", " #{file}", file.delete_suffix("}"), "", "not a template", JSON.generate(JSON.parse(file)) ].each do |other|
      import_file(other)
      assert_import_refused("TEMPLATE_SIGNATURE_INVALID")
    end
  end

  test "a signed file of another format version is refused" do
    document = JSON.parse(export_file).except("signature")
    [ document.merge("formatVersion" => 2), document.merge("format" => "other") ].each do |unsupported|
      import_file(TemplateSignature.sign(unsupported))
      assert_import_refused("TEMPLATE_VERSION_UNSUPPORTED")
    end
  end

  test "a missing connection is named and nothing is created" do
    import_file(export_file, connections: importer_connections.except("discord"))

    assert_import_refused("WORKFLOW_INVALID")
    assert_equal(
      [ { "location" => "query.connections.discord", "code" => "CONNECTION_REQUIRED",
          "message" => "discord.send_message needs a discord connection", "nodeId" => "node_1" } ],
      JSON.parse(response.body)["errors"]
    )
  end

  test "a signed file still goes through the save-time rules" do
    document = JSON.parse(export_file).except("signature")
    document["nodes"][0]["config"] = {}
    import_file(TemplateSignature.sign(document))

    assert_import_refused("WORKFLOW_INVALID")
  end

  test "import refuses a connection that is not a uuid, and requires authentication" do
    file = export_file
    import_file(file, connections: importer_connections.merge("github" => "nope"))
    assert_import_refused("VALIDATION_FAILED")

    post "/api/v1/workflows/import", params: file, headers: { "Content-Type" => "application/octet-stream" }
    assert_response :unauthorized
  end

  test "invalid schema returns 422" do
    post "/api/v1/workflows",
         params: { name: "" }.to_json,
         headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    assert_response :unprocessable_entity
    body = JSON.parse(response.body)
    assert_equal "VALIDATION_FAILED", body["code"]
    assert body["errors"].present?
  end

  test "invalid graph returns 422 WORKFLOW_INVALID" do
    payload = sample_payload.merge(
      "nodes" => [
        {
          "id" => "node_1",
          "type" => "discord.send_message",
          "connectionId" => "0193a6c4-7a01-7b55-8e2c-41d0c9f3b822",
          "config" => { "content" => "x" }
        },
        {
          "id" => "node_2",
          "type" => "discord.send_message",
          "connectionId" => "0193a6c4-7a01-7b55-8e2c-41d0c9f3b822",
          "config" => { "content" => "y" }
        }
      ],
      "edges" => [
        { "from" => "trigger", "to" => "node_1" },
        { "from" => "trigger", "to" => "node_2" }
      ]
    )
    post "/api/v1/workflows",
         params: payload.to_json,
         headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    assert_response :unprocessable_entity
    assert_equal "application/problem+json", response.media_type
    body = JSON.parse(response.body)
    assert_equal "WORKFLOW_INVALID", body["code"]
    assert body["errors"].any? { |e| e["code"] == "MULTIPLE_SUCCESSORS" }
  end

  test "pagination returns nextCursor" do
    2.times do |i|
      post "/api/v1/workflows",
           params: sample_payload.merge("name" => "Workflow #{i}").to_json,
           headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
      assert_response :created
    end

    get "/api/v1/workflows", params: { limit: 1 }, headers: auth_headers(sub: USER_A)
    assert_response :success
    body = JSON.parse(response.body)
    assert_equal 1, body["items"].length
    assert body["nextCursor"].present?

    get "/api/v1/workflows", params: { limit: 1, cursor: body["nextCursor"] }, headers: auth_headers(sub: USER_A)
    assert_response :success
    assert_equal 1, JSON.parse(response.body)["items"].length
  end

  test "workflow version is immutable" do
    post "/api/v1/workflows",
         params: sample_payload.to_json,
         headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    workflow_id = JSON.parse(response.body)["id"]
    version = WorkflowVersion.find_by!(workflow_id: workflow_id, version: 1)
    assert_raises(ActiveRecord::ReadOnlyRecord) do
      version.update!(definition: {})
    end
  end

  test "test enqueue workflow.run with mode test" do
    post "/api/v1/workflows",
         params: sample_payload.to_json,
         headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    workflow_id = JSON.parse(response.body)["id"]

    post "/api/v1/workflows/#{workflow_id}/test",
         params: { triggerData: { title: "demo" } }.to_json,
         headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    assert_response :accepted
    assert_response_schema_confirm(202)
    body = JSON.parse(response.body)
    assert_equal workflow_id, body["workflowId"]
    assert response.headers["Location"].include?(body["runId"])

    outbox = Outbox.pending.sole
    assert_equal "workflow.run", outbox.routing_key
    assert_equal "test", outbox.payload.dig("data", "mode")
    assert_equal body["runId"], outbox.payload.dig("data", "runId")
  end

  test "enable publishes workflow.activated" do
    workflow_id = create_workflow!
    assert_equal false, JSON.parse(response.body)["enabled"]

    post "/api/v1/workflows/#{workflow_id}/enable", headers: auth_headers(sub: USER_A)
    assert_response :success
    assert_response_schema_confirm
    body = JSON.parse(response.body)
    assert_equal true, body["enabled"]

    outbox = Outbox.pending.sole
    assert_equal "area.events", outbox.exchange
    assert_equal "workflow.activated", outbox.routing_key
    assert_equal workflow_id, outbox.payload.dig("data", "workflowId")
    assert_equal 1, outbox.payload.dig("data", "version")
    assert_equal USER_A, outbox.payload.dig("data", "userId")
    assert_equal "github.issue_opened", outbox.payload.dig("data", "trigger", "type")
  end

  test "second enable is idempotent and does not duplicate outbox row" do
    workflow_id = create_workflow!
    post "/api/v1/workflows/#{workflow_id}/enable", headers: auth_headers(sub: USER_A)
    assert_response :success
    assert_equal 1, Outbox.pending.count

    post "/api/v1/workflows/#{workflow_id}/enable", headers: auth_headers(sub: USER_A)
    assert_response :success
    assert_equal 1, Outbox.pending.count
  end

  test "enable returns 409 when workflow needs update" do
    workflow_id = create_workflow!
    Workflow.find(workflow_id).update!(status: "needs_update")

    post "/api/v1/workflows/#{workflow_id}/enable", headers: auth_headers(sub: USER_A)
    assert_response :conflict
    assert_equal "WORKFLOW_NEEDS_UPDATE", JSON.parse(response.body)["code"]
    assert_equal false, Workflow.find(workflow_id).enabled
    assert_equal 0, Outbox.count
  end

  test "enable requires authentication" do
    workflow_id = create_workflow!
    post "/api/v1/workflows/#{workflow_id}/enable"
    assert_response :unauthorized
  end

  test "enable returns 404 for another user" do
    workflow_id = create_workflow!
    post "/api/v1/workflows/#{workflow_id}/enable", headers: auth_headers(sub: USER_B)
    assert_response :not_found
  end

  test "disable publishes workflow.deactivated" do
    workflow_id = create_workflow!
    post "/api/v1/workflows/#{workflow_id}/enable", headers: auth_headers(sub: USER_A)
    Outbox.delete_all

    post "/api/v1/workflows/#{workflow_id}/disable", headers: auth_headers(sub: USER_A)
    assert_response :success
    assert_response_schema_confirm
    assert_equal false, JSON.parse(response.body)["enabled"]

    outbox = Outbox.pending.sole
    assert_equal "workflow.deactivated", outbox.routing_key
    assert_equal workflow_id, outbox.payload.dig("data", "workflowId")
  end

  test "second disable is idempotent" do
    workflow_id = create_workflow!
    post "/api/v1/workflows/#{workflow_id}/enable", headers: auth_headers(sub: USER_A)
    post "/api/v1/workflows/#{workflow_id}/disable", headers: auth_headers(sub: USER_A)
    assert_equal 2, Outbox.count

    post "/api/v1/workflows/#{workflow_id}/disable", headers: auth_headers(sub: USER_A)
    assert_response :success
    assert_equal 2, Outbox.count
  end

  test "update enabled workflow republishes workflow.activated with new version" do
    workflow_id = create_workflow!
    post "/api/v1/workflows/#{workflow_id}/enable", headers: auth_headers(sub: USER_A)
    Outbox.delete_all

    put "/api/v1/workflows/#{workflow_id}",
        params: sample_payload.merge("name" => "Renamed").to_json,
        headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    assert_response :success
    assert_equal 2, JSON.parse(response.body)["version"]

    outbox = Outbox.pending.sole
    assert_equal "workflow.activated", outbox.routing_key
    assert_equal 2, outbox.payload.dig("data", "version")
  end

  test "update disabled workflow does not publish lifecycle event" do
    workflow_id = create_workflow!
    put "/api/v1/workflows/#{workflow_id}",
        params: sample_payload.merge("name" => "Renamed").to_json,
        headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    assert_response :success
    assert_equal 0, Outbox.count
  end

  test "delete enabled workflow publishes workflow.deactivated" do
    workflow_id = create_workflow!
    post "/api/v1/workflows/#{workflow_id}/enable", headers: auth_headers(sub: USER_A)
    Outbox.delete_all

    delete "/api/v1/workflows/#{workflow_id}", headers: auth_headers(sub: USER_A)
    assert_response :no_content

    outbox = Outbox.pending.sole
    assert_equal "workflow.deactivated", outbox.routing_key
  end

  test "test returns 409 when workflow needs update" do
    post "/api/v1/workflows",
         params: sample_payload.to_json,
         headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    workflow_id = JSON.parse(response.body)["id"]
    Workflow.find(workflow_id).update!(status: "needs_update")

    post "/api/v1/workflows/#{workflow_id}/test", headers: auth_headers(sub: USER_A)
    assert_response :conflict
    assert_equal "WORKFLOW_NEEDS_UPDATE", JSON.parse(response.body)["code"]
  end

  test "a node version change in a new catalog makes the workflow need an update until it is saved again" do
    CatalogConsumer.handle(CatalogTestHelper.announced(hash: CatalogTestHelper::HASH_A).to_json)
    payload = sample_payload
    payload["nodes"][0]["type"] = "github.create_issue"
    payload["nodes"][0]["config"] = { "repo" => "acme/api", "title" => "{{ trigger.title }}" }
    post "/api/v1/workflows",
         params: payload.to_json,
         headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    assert_response :created
    workflow_id = JSON.parse(response.body)["id"]
    assert_equal CatalogTestHelper::HASH_A, WorkflowVersion.find_by!(workflow_id: workflow_id, version: 1).catalog_hash

    envelope = CatalogTestHelper.announced(hash: CatalogTestHelper::HASH_B, at: "2026-12-10T11:00:00.000Z")
    envelope["data"]["catalog"] = CatalogTestHelper.catalog_with(
      hash: CatalogTestHelper::HASH_B, versions: { "github.create_issue" => 2 }
    )
    assert CatalogConsumer.handle(envelope.to_json)

    get "/api/v1/workflows/#{workflow_id}", headers: auth_headers(sub: USER_A)
    assert_response :success
    assert_response_schema_confirm
    assert_equal "needs_update", JSON.parse(response.body)["status"]

    post "/api/v1/workflows/#{workflow_id}/test", headers: auth_headers(sub: USER_A)
    assert_response :conflict
    assert_equal "WORKFLOW_NEEDS_UPDATE", JSON.parse(response.body)["code"]

    put "/api/v1/workflows/#{workflow_id}",
        params: payload.to_json,
        headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    assert_response :success
    assert_equal "ready", JSON.parse(response.body)["status"]
    assert_equal CatalogTestHelper::HASH_B, WorkflowVersion.find_by!(workflow_id: workflow_id, version: 2).catalog_hash

    post "/api/v1/workflows/#{workflow_id}/test", headers: auth_headers(sub: USER_A)
    assert_response :accepted
  end

  test "a reference to an undeclared key returns 422 TEMPLATE_UNKNOWN_KEY" do
    payload = sample_payload
    payload["nodes"][0]["config"]["content"] = "{{ trigger.secret }}"
    post_workflow(payload)

    assert_response :unprocessable_entity
    assert_equal "application/problem+json", response.media_type
    body = JSON.parse(response.body)
    assert_equal "WORKFLOW_INVALID", body["code"]
    assert_equal(
      [ { "location" => "body.nodes[0].config.content", "code" => "TEMPLATE_UNKNOWN_KEY",
          "message" => "trigger.secret is not an output of its node", "nodeId" => "node_1" } ],
      body["errors"]
    )
    assert_equal 0, Workflow.count
  end

  test "a key declared by the config of a dynamic node instance can be referenced, no other" do
    payload = sample_payload
    payload["nodes"] = [
      { "id" => "extract", "type" => "ai.extract",
        "config" => { "text" => "{{ trigger.title }}", "fields" => [ "customer", "priority" ] } },
      { "id" => "notify", "type" => "discord.send_message",
        "connectionId" => "0193a6c4-7a01-7b55-8e2c-41d0c9f3b822",
        "config" => { "content" => "{{ extract.customer }} ({{ extract.priority }})" } }
    ]
    payload["edges"] = [ { "from" => "trigger", "to" => "extract" }, { "from" => "extract", "to" => "notify" } ]
    post_workflow(payload)
    assert_response :created

    payload["nodes"][1]["config"]["content"] = "{{ extract.amount }}"
    post_workflow(payload)
    assert_response :unprocessable_entity
    assert_equal [ "TEMPLATE_UNKNOWN_KEY" ], JSON.parse(response.body)["errors"].map { |e| e["code"] }
  end

  test "every error is returned at once" do
    payload = sample_payload
    payload["trigger"]["config"] = {}
    payload["nodes"][0]["config"] = { "content" => "{{ node_9.x }}", "extra" => 1 }
    payload["edges"] << { "from" => "node_1", "to" => "node_1" }
    post_workflow(payload)

    assert_response :unprocessable_entity
    codes = JSON.parse(response.body)["errors"].map { |e| e["code"] }
    assert_equal %w[CYCLE MERGE MISSING_INPUT TEMPLATE_NOT_ANCESTOR UNKNOWN_INPUT], codes.sort
  end

  test "create and update return 503 before the first catalog" do
    post_workflow(sample_payload)
    workflow_id = JSON.parse(response.body)["id"]
    CatalogSnapshot.delete_all

    post_workflow(sample_payload)
    assert_response :service_unavailable
    assert_equal "CATALOG_UNAVAILABLE", JSON.parse(response.body)["code"]
    assert_equal "5", response.headers["Retry-After"]

    put "/api/v1/workflows/#{workflow_id}",
        params: sample_payload.to_json,
        headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    assert_response :service_unavailable
    assert_equal 1, Workflow.find(workflow_id).active_version
  end

  private

  def create_workflow!
    post "/api/v1/workflows",
         params: sample_payload.to_json,
         headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    assert_response :created
    JSON.parse(response.body)["id"]
  end

  def auth_headers(sub:)
    AuthTestHelper.auth_headers(sub:)
  end
end
