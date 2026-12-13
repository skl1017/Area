class Workflow < ApplicationRecord
  STATUSES = %w[ready needs_update].freeze

  has_many :workflow_versions, foreign_key: :workflow_id, dependent: :destroy, inverse_of: :workflow

  validates :name, presence: true, length: { maximum: 80 }
  validates :status, inclusion: { in: STATUSES }
  validates :active_version, numericality: { only_integer: true, greater_than: 0 }

  before_create { self.id = SecureRandom.uuid_v7 if id.blank? }

  scope :not_deleted, -> { where(deleted_at: nil) }
  scope :owned_by, ->(user_id) { not_deleted.where(user_id: user_id) }

  def self.create_with_version!(user_id:, name:, definition:)
    transaction do
      catalog = CatalogSnapshot.current_for_save
      workflow = create!(
        user_id: user_id,
        name: name,
        active_version: 1,
        enabled: false,
        status: status_against(definition, catalog)
      )
      workflow.workflow_versions.create!(version: 1, definition: definition, catalog_hash: catalog&.catalog_hash)
      workflow
    end
  end

  # A version is saved against the catalog served: it is ready unless it uses a
  # node that catalog does not have. Refusing such a definition with a 422 is
  # save-time validation (T049).
  def self.status_against(definition, catalog)
    return "ready" if catalog.nil?

    index = CatalogCompatibility.node_index(catalog.catalog)
    CatalogCompatibility.breaking_changes(definition, index, index).empty? ? "ready" : "needs_update"
  end

  def latest_version_record
    workflow_versions.find_by!(version: active_version)
  end

  # A new version is saved against the catalog served now: it clears
  # needs_update (WorkflowStaleness) unless it still uses a node that is gone.
  def save_new_version!(name:, definition:)
    transaction do
      # Before lock!: WorkflowStaleness takes the catalog lock, then row locks.
      catalog = CatalogSnapshot.current_for_save
      lock!
      next_version = active_version + 1
      workflow_versions.create!(version: next_version, definition: definition, catalog_hash: catalog&.catalog_hash)
      update!(name: name, active_version: next_version, status: self.class.status_against(definition, catalog))
    end
    reload
  end

  def soft_delete!
    update!(deleted_at: Time.current, enabled: false)
  end

  def trigger_type
    latest_version_record.definition.dig("trigger", "type")
  end
end
