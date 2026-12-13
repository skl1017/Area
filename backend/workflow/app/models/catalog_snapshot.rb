# Catalogs announced by the Worker (catalog.announced). The one announced last
# is the one served (doc/api/v0/catalog.asyncapi.yaml).
class CatalogSnapshot < ApplicationRecord
  self.primary_key = "catalog_hash"

  # By announcement time, not storage time: a message requeued, or consumed by
  # another replica, never replaces a catalog announced after it.
  scope :latest, -> { order(announced_at: :desc, received_at: :desc) }

  def self.current_hash
    latest.pick(:catalog_hash)
  end

  def self.current
    latest.first
  end

  # Taken before any workflow row lock: a version is either saved with the new
  # hash or seen by WorkflowStaleness.
  def self.current_for_save
    connection.execute("LOCK TABLE #{quoted_table_name} IN SHARE MODE")
    current
  end

  # Stores a catalog announced at announced_at. A hash already stored has no
  # effect: every Worker replica re-announces on each reconnection, so a
  # replica still on an older version must not bring its catalog back.
  # Marking runs in the same transaction: once the hash is stored, a
  # redelivery has no effect.
  # Returns true when the catalog was new.
  def self.record!(catalog:, translations:, announced_at:)
    hash = catalog.fetch("catalogHash")
    transaction do
      connection.execute("LOCK TABLE #{quoted_table_name} IN SHARE ROW EXCLUSIVE MODE")
      previous = current
      result = insert(
        {
          catalog_hash: hash,
          catalog: catalog,
          translations: translations,
          announced_at: announced_at,
          received_at: Time.current
        },
        unique_by: :catalog_hash,
        returning: [ :catalog_hash ]
      )
      next false if result.rows.empty?

      WorkflowStaleness.mark!(catalog, previous: previous&.catalog) if current_hash == hash
      true
    end
  end
end
