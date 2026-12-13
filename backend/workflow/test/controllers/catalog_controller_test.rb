require "test_helper"

class CatalogControllerTest < ActionDispatch::IntegrationTest
  include CatalogTestHelper

  ETAG_A = %("#{CatalogTestHelper::HASH_A}").freeze

  test "503 before the first catalog" do
    get "/api/v1/catalog"
    assert_response :service_unavailable
    assert_equal "application/problem+json", response.media_type
    assert_equal "CATALOG_UNAVAILABLE", JSON.parse(response.body)["code"]
    assert_equal "5", response.headers["Retry-After"]
  end

  test "serves the catalog with its hash as ETag, without authentication" do
    store_catalog!
    get "/api/v1/catalog"
    assert_response :success
    assert_response_schema_confirm
    assert_equal ETAG_A, response.headers["ETag"]
    assert_includes response.headers["Cache-Control"], "no-cache"
    body = JSON.parse(response.body)
    assert_equal HASH_A, body["catalogHash"]
    assert_equal %w[ai core discord github], body["services"].map { |service| service["id"] }
  end

  test "304 when If-None-Match matches" do
    store_catalog!
    [ ETAG_A, "W/#{ETAG_A}", %("sha256:old", #{ETAG_A}), "*" ].each do |header|
      get "/api/v1/catalog", headers: { "If-None-Match" => header }
      assert_response :not_modified, header
      assert_equal ETAG_A, response.headers["ETag"]
      assert_empty response.body
    end
  end

  test "200 with the new ETag when the catalog changed" do
    store_catalog!
    store_catalog!(hash: HASH_B, at: Time.utc(2026, 12, 11))
    get "/api/v1/catalog", headers: { "If-None-Match" => ETAG_A }
    assert_response :success
    assert_equal %("#{HASH_B}"), response.headers["ETag"]
  end

  test "serves the labels of a locale" do
    store_catalog!
    get "/api/v1/catalog/i18n/fr"
    assert_response :success
    assert_response_schema_confirm
    assert_equal ETAG_A, response.headers["ETag"]
    assert_equal "Créer une issue dans un dépôt", JSON.parse(response.body)["github.create_issue.description"]

    get "/api/v1/catalog/i18n/fr", headers: { "If-None-Match" => ETAG_A }
    assert_response :not_modified
  end

  test "422 for an unknown locale" do
    store_catalog!
    get "/api/v1/catalog/i18n/de"
    assert_response :unprocessable_entity
    body = JSON.parse(response.body)
    assert_equal "VALIDATION_FAILED", body["code"]
    assert_equal "path.locale", body["errors"].sole["location"]
  end

  test "i18n is unavailable before the first catalog" do
    get "/api/v1/catalog/i18n/en"
    assert_response :service_unavailable
  end
end
