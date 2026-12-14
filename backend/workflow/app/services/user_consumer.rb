# Consumes user.deleted from area.events and purges the user's data
# (doc/api/v0/user.asyncapi.yaml). Supervision, ack and retries: EventConsumer.
module UserConsumer
  extend EventConsumer

  QUEUE_NAME = "q.workflow.users"
  ROUTING_KEY = "user.deleted"
  # Exactly the arguments auth-service declares (src/lib/rabbitmq.ts).
  QUEUE_ARGUMENTS = { "x-queue-type" => "quorum" }.freeze
  UUID_PATTERN = /\A\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/

  # A message that can never be applied: rejected without requeue.
  class InvalidMessage < StandardError; end

  class << self
    # Validates an envelope and purges the user. Idempotent.
    def handle(body)
      data = parse(body)
      Rails.application.executor.wrap { purge!(data["userId"], data["deletedAt"]) }
    end

    # Hard delete of every workflow of the user, soft-deleted ones included
    # (versions follow by cascade), and of the outbox rows that name them.
    def purge!(user_id, deleted_at)
      ApplicationRecord.transaction do
        DeletedUser.upsert({ user_id: user_id, deleted_at: deleted_at }, unique_by: :user_id)
        Workflow.where(user_id: user_id).delete_all
        Outbox.where("payload #>> '{data,userId}' = ?", user_id).delete_all
      end
    end

    private

    def parse(body)
      envelope = JSON.parse(body)
      invalid!("not a JSON object") unless envelope.is_a?(Hash)
      invalid!("type is #{envelope["type"].inspect}") unless envelope["type"] == ROUTING_KEY
      data = envelope["data"]
      invalid!("data is not an object") unless data.is_a?(Hash)
      invalid!("unexpected data keys") unless data.keys.sort == %w[deletedAt userId]
      invalid!("userId is not a UUID") unless data["userId"].is_a?(String) && UUID_PATTERN.match?(data["userId"])
      { "userId" => data["userId"].downcase, "deletedAt" => time(data["deletedAt"]) }
    rescue JSON::ParserError => e
      invalid!("invalid JSON: #{e.message.truncate(120)}")
    end

    def time(value)
      invalid!("deletedAt is missing") unless value.is_a?(String)
      Time.iso8601(value)
    rescue ArgumentError
      invalid!("deletedAt is not an ISO 8601 time")
    end

    def invalid!(message)
      raise InvalidMessage, message
    end
  end
end
