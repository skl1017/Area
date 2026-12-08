require "test_helper"

class WorkflowsControllerTest < ActionDispatch::IntegrationTest
  USER_A = "0193a6c4-0000-7000-8000-000000000001"
  USER_B = "0193a6c4-0000-7000-8000-000000000002"

  def sample_payload
    JSON.parse(Rails.root.join("test/fixtures/workflow_payload.json").read)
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

  private

  def auth_headers(sub:)
    AuthTestHelper.auth_headers(sub:)
  end
end
