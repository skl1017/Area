class WorkflowVersion < ApplicationRecord
  self.primary_key = [ :workflow_id, :version ]

  belongs_to :workflow

  def readonly?
    persisted?
  end
end
