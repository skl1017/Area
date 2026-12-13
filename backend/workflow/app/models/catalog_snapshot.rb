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

  # Stores a catalog announced at announced_at. A hash already stored has no
  # effect: every Worker replica re-announces on each reconnection, so a
  # replica still on an older version must not bring its catalog back.
  # Returns true when the catalog was new.
  def self.record!(catalog:, translations:, announced_at:)
    result = insert(
      {
        catalog_hash: catalog.fetch("catalogHash"),
        catalog: catalog,
        translations: translations,
        announced_at: announced_at,
        received_at: Time.current
      },
      unique_by: :catalog_hash,
      returning: [ :catalog_hash ]
    )
    result.rows.any?
  end
end
