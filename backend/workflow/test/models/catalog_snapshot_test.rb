require "test_helper"

class CatalogSnapshotTest < ActiveSupport::TestCase
  include CatalogTestHelper

  T0 = Time.utc(2026, 12, 10, 10)

  test "no catalog before the first announcement" do
    assert_nil CatalogSnapshot.current_hash
    assert_nil CatalogSnapshot.current
  end

  test "the first catalog becomes current" do
    assert store_catalog!
    assert_equal HASH_A, CatalogSnapshot.current_hash
    assert_equal "GitHub", CatalogSnapshot.current.translations["en"]["services.github.name"]
  end

  test "a hash already stored has no effect" do
    store_catalog!(at: T0)
    assert_not store_catalog!(at: T0 + 1.minute)
    assert_equal 1, CatalogSnapshot.count
    assert_equal T0, CatalogSnapshot.current.announced_at
  end

  test "a catalog announced later becomes current" do
    store_catalog!(at: T0)
    assert store_catalog!(hash: HASH_B, at: T0 + 1.minute)
    assert_equal HASH_B, CatalogSnapshot.current_hash
  end

  test "a catalog announced earlier but stored later is not served" do
    store_catalog!(hash: HASH_B, at: T0 + 1.minute)
    assert store_catalog!(hash: HASH_A, at: T0)
    assert_equal HASH_B, CatalogSnapshot.current_hash
  end

  test "an older replica re-announcing its catalog does not bring it back" do
    store_catalog!(hash: HASH_A, at: T0)
    store_catalog!(hash: HASH_B, at: T0 + 1.minute)
    assert_not store_catalog!(hash: HASH_A, at: T0 + 2.minutes)
    assert_equal HASH_B, CatalogSnapshot.current_hash
  end

  test "stores and serves input resource metadata from the catalog" do
    catalog = announced["data"]["catalog"]
    input = catalog.dig("services", 0, "nodes", 0, "inputs", 0)
    input["resource"] = "webhook"
    assert store_catalog!
    stored = CatalogSnapshot.current.catalog.dig("services", 0, "nodes", 0, "inputs", 0)
    assert_equal "webhook", stored["resource"]
  end
end
