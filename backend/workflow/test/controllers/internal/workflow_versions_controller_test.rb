require "test_helper"

module Internal
  class WorkflowVersionsControllerTest < ActionDispatch::IntegrationTest
    USER_A = "0193a6c4-0000-7000-8000-000000000001".freeze
    USER_B = "0193a6c4-0000-7000-8000-000000000002".freeze

    setup do
      CatalogTestHelper.store_catalog!
      payload = JSON.parse(Rails.root.join("test/fixtures/workflow_payload.json").read)
      @definition = payload.slice("trigger", "nodes", "edges")
      @workflow = Workflow.create_with_version!(user_id: USER_A, name: payload["name"], definition: @definition)
    end

    def committee_options
      @committee_options ||= super.merge(
        schema_path: Rails.root.join("../../doc/api/internal/workflow.openapi.yaml").expand_path.to_s
      )
    end

    def get_version(version: 1, user_id: USER_A, headers: AuthTestHelper.service_headers)
      query = user_id ? "?userId=#{user_id}" : ""
      get "/internal/workflows/#{@workflow.id}/versions/#{version}#{query}", headers: headers
    end

    test "serves a version to the Worker" do
      get_version
      assert_response :success
      assert_response_schema_confirm
      body = JSON.parse(response.body)
      assert_equal [ @workflow.id, 1, USER_A ], body.values_at("workflowId", "version", "userId")
      assert_equal @definition, body.slice("trigger", "nodes", "edges")
    end

    test "serves an older version and a deleted workflow" do
      changed = @definition.deep_dup
      changed["nodes"][0]["config"]["content"] = "v2"
      @workflow.save_new_version!(name: "Renamed", definition: changed)
      @workflow.soft_delete!

      get_version(version: 1)
      assert_response :success
      assert_equal @definition["nodes"], JSON.parse(response.body)["nodes"]
      get_version(version: 2)
      assert_equal "v2", JSON.parse(response.body).dig("nodes", 0, "config", "content")
    end

    test "404 for another user or an unknown version" do
      [ { user_id: USER_B }, { version: 2 }, { user_id: "not-a-uuid" } ].each do |args|
        get_version(**args)
        assert_response :not_found, args.inspect
        assert_equal "NOT_FOUND", JSON.parse(response.body)["code"]
      end
    end

    test "422 without userId" do
      get_version(user_id: nil)
      assert_response :unprocessable_entity
      assert_equal "query.userId", JSON.parse(response.body).dig("errors", 0, "location")
    end

    test "401 without a service token" do
      [ {}, AuthTestHelper.auth_headers(sub: USER_A), AuthTestHelper.service_headers(aud: "connector-service") ].each do |headers|
        get_version(headers: headers)
        assert_response :unauthorized
        assert_equal "application/problem+json", response.media_type
      end
    end

    test "403 for another client or scope" do
      [ AuthTestHelper.service_headers(sub: "svc:hook"), AuthTestHelper.service_headers(scope: "credentials:read") ].each do |headers|
        get_version(headers: headers)
        assert_response :forbidden
        assert_equal "FORBIDDEN", JSON.parse(response.body)["code"]
      end
    end
  end
end
