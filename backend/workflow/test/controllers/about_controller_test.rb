require "test_helper"

class AboutControllerTest < ActionDispatch::IntegrationTest
  include CatalogTestHelper

  test "answers 200 with no service before the first catalog" do
    get "/about.json"
    assert_response :success
    assert_response_schema_confirm
    body = JSON.parse(response.body)
    assert_empty body["server"]["services"]
    assert_kind_of Integer, body["server"]["current_time"]
    assert body["client"]["host"].present?
  end

  test "lists triggers as actions and reactions as reactions" do
    store_catalog!
    get "/about.json"
    assert_response :success
    assert_response_schema_confirm
    services = JSON.parse(response.body)["server"]["services"]
    # core only has a condition: it is left out.
    assert_equal [
      {
        "name" => "ai",
        "actions" => [],
        "reactions" => [ { "name" => "extract", "description" => "Extract fields from a text" } ]
      },
      {
        "name" => "discord",
        "actions" => [],
        "reactions" => [ { "name" => "send_message", "description" => "Send a message to a channel" } ]
      },
      {
        "name" => "github",
        "actions" => [ { "name" => "issue_opened", "description" => "An issue is opened in a repository" } ],
        "reactions" => [ { "name" => "create_issue", "description" => "Create an issue in a repository" } ]
      }
    ], services
  end
end
