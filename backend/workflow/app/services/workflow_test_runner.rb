# Enqueues a production workflow.run job with mode=test (run-service must persist mode from run.*; see #127).
class WorkflowTestRunner
  def initialize(workflow:, user_id:, trigger_data: nil)
    @workflow = workflow
    @user_id = user_id
    @trigger_data = trigger_data
  end

  def call
    raise ApiProblem.needs_update if @workflow.status == "needs_update"

    run_id = SecureRandom.uuid_v7
    occurred_at = Time.current.utc.iso8601(3)
    event_data = @trigger_data.nil? ? {} : @trigger_data

    envelope = {
      "messageId" => SecureRandom.uuid_v7,
      "type" => "workflow.run",
      "schemaVersion" => 1,
      "occurredAt" => occurred_at,
      "attempt" => 1,
      "data" => {
        "runId" => run_id,
        "workflowId" => @workflow.id,
        "version" => @workflow.active_version,
        "userId" => @user_id,
        "mode" => "test",
        "triggerEvent" => {
          "key" => "test:#{run_id}",
          "occurredAt" => occurred_at,
          "data" => event_data
        }
      }
    }

    Outbox.transaction do
      Outbox.create!(
        exchange: "area.jobs",
        routing_key: "workflow.run",
        payload: envelope
      )
    end

    {
      runId: run_id,
      workflowId: @workflow.id,
      version: @workflow.active_version
    }
  end
end
