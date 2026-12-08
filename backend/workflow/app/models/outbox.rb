class Outbox < ApplicationRecord
  self.table_name = "outbox"

  before_create { self.id = SecureRandom.uuid_v7 if id.blank? }

  scope :pending, -> { where(sent_at: nil).order(:created_at) }
end
