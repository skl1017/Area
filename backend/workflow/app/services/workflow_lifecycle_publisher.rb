# Writes workflow.activated / workflow.deactivated to the outbox (same transaction as enabled state).
class WorkflowLifecyclePublisher
  EVENTS_EXCHANGE = "area.events"

  def self.publish_activated!(workflow)
    publish!(workflow, "workflow.activated")
  end

  def self.publish_deactivated!(workflow)
    publish!(workflow, "workflow.deactivated")
  end

  def self.publish!(workflow, event_type)
    definition = workflow.latest_version_record.definition
    trigger = definition["trigger"] || {}

    envelope = {
      "messageId" => SecureRandom.uuid_v7,
      "type" => event_type,
      "schemaVersion" => 1,
      "occurredAt" => Time.current.utc.iso8601(3),
      "attempt" => 1,
      "data" => {
        "workflowId" => workflow.id,
        "version" => workflow.active_version,
        "userId" => workflow.user_id,
        "trigger" => trigger
      }
    }

    Outbox.create!(
      exchange: EVENTS_EXCHANGE,
      routing_key: event_type,
      payload: envelope
    )
  end

  private_class_method :publish!
end
