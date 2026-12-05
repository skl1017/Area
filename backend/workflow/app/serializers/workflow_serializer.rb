class WorkflowSerializer
  def self.workflow(workflow)
    definition = workflow.latest_version_record.definition
    {
      id: workflow.id,
      name: workflow.name,
      enabled: workflow.enabled,
      version: workflow.active_version,
      status: workflow.status,
      trigger: definition["trigger"] || {},
      nodes: definition["nodes"] || [],
      edges: definition["edges"] || [],
      createdAt: workflow.created_at.utc.iso8601(3),
      updatedAt: workflow.updated_at.utc.iso8601(3)
    }
  end

  def self.summary(workflow)
    {
      id: workflow.id,
      name: workflow.name,
      enabled: workflow.enabled,
      version: workflow.active_version,
      status: workflow.status,
      triggerType: workflow.trigger_type,
      updatedAt: workflow.updated_at.utc.iso8601(3)
    }
  end
end
