class Workflow < ApplicationRecord
  STATUSES = %w[ready needs_update].freeze

  has_many :workflow_versions, foreign_key: :workflow_id, dependent: :destroy, inverse_of: :workflow

  validates :name, presence: true, length: { maximum: 80 }
  validates :status, inclusion: { in: STATUSES }
  validates :active_version, numericality: { only_integer: true, greater_than: 0 }

  before_create { self.id = SecureRandom.uuid_v7 if id.blank? }

  scope :not_deleted, -> { where(deleted_at: nil) }
  scope :owned_by, ->(user_id) { not_deleted.where(user_id: user_id) }

  # Validation runs under the SHARE lock of current_for_save: the version is
  # validated against the very catalog whose hash it stores.
  def self.create_with_version!(user_id:, name:, definition:)
    transaction do
      catalog = CatalogSnapshot.current_for_save
      WorkflowValidator.validate!(definition, catalog)
      workflow = create!(
        user_id: user_id,
        name: name,
        active_version: 1,
        enabled: false,
        status: "ready"
      )
      workflow.workflow_versions.create!(version: 1, definition: definition, catalog_hash: catalog.catalog_hash)
      workflow
    end
  end

  def latest_version_record
    workflow_versions.find_by!(version: active_version)
  end

  def save_new_version!(name:, definition:)
    transaction do
      # Before lock!: same lock order as WorkflowStaleness.
      catalog = CatalogSnapshot.current_for_save
      WorkflowValidator.validate!(definition, catalog)
      lock!
      next_version = active_version + 1
      workflow_versions.create!(version: next_version, definition: definition, catalog_hash: catalog.catalog_hash)
      # Validated against the catalog it is saved with: compatible by definition.
      update!(name: name, active_version: next_version, status: "ready")
      WorkflowLifecyclePublisher.publish_activated!(self) if enabled
    end
    reload
  end

  def enable!
    transaction do
      lock!
      raise ApiProblem.needs_update if status == "needs_update"

      next false if enabled

      update!(enabled: true)
      WorkflowLifecyclePublisher.publish_activated!(self)
      true
    end
  end

  def disable!
    transaction do
      lock!
      next false if !enabled

      update!(enabled: false)
      WorkflowLifecyclePublisher.publish_deactivated!(self)
      true
    end
  end

  def soft_delete!
    transaction do
      lock!
      was_enabled = enabled
      update!(deleted_at: Time.current, enabled: false)
      WorkflowLifecyclePublisher.publish_deactivated!(self) if was_enabled
    end
  end

  def trigger_type
    latest_version_record.definition.dig("trigger", "type")
  end
end
