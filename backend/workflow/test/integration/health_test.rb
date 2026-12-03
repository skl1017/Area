require "test_helper"

class HealthTest < ActionDispatch::IntegrationTest
  test "GET /health/live answers ok without touching dependencies" do
    get "/health/live"

    assert_response :ok
    assert_equal({ "status" => "ok" }, response.parsed_body)
  end
end
