require "test_helper"

# user.deleted: purge of a deleted user's workflows (doc/api/v0/user.asyncapi.yaml).
class UserConsumerTest < ActionDispatch::IntegrationTest
  USER_A = "0193a6c4-0000-7000-8000-0000000000a1"
  USER_B = "0193a6c4-0000-7000-8000-0000000000b2"

  setup { UserConsumer.instance_variable_set(:@stop, false) }

  class FakeChannel
    attr_reader :acks, :rejects

    def initialize
      @acks = []
      @rejects = []
    end

    def ack(tag) = @acks << tag
    def reject(tag, requeue) = @rejects << [ tag, requeue ]
    def open? = true
  end

  def event(user_id = USER_A, **data)
    {
      messageId: "0193a6f0-7c1e-7a11-9d0e-6f1c2b3a4d91",
      type: "user.deleted",
      schemaVersion: 1,
      occurredAt: "2026-12-13T16:00:00.000Z",
      attempt: 1,
      data: { userId: user_id, deletedAt: "2026-12-13T16:00:00.000Z" }.merge(data)
    }.to_json
  end

  def auth_headers(sub:)
    AuthTestHelper.auth_headers(sub:)
  end

  def create_workflow(user_id)
    post "/api/v1/workflows",
         params: JSON.parse(Rails.root.join("test/fixtures/workflow_payload.json").read).to_json,
         headers: auth_headers(sub: user_id).merge("Content-Type" => "application/json")
    assert_response :created
    JSON.parse(response.body)["id"]
  end

  test "purges every workflow of the user, their versions and outbox rows, and nothing else" do
    kept = create_workflow(USER_A)
    deleted = create_workflow(USER_A)
    delete "/api/v1/workflows/#{deleted}", headers: auth_headers(sub: USER_A)
    theirs = create_workflow(USER_B)
    Outbox.create!(exchange: "area.jobs", routing_key: "workflow.run", payload: { data: { userId: USER_A } })
    Outbox.create!(exchange: "area.jobs", routing_key: "workflow.run", payload: { data: { userId: USER_B } })

    UserConsumer.handle(event)

    assert_empty Workflow.where(id: [ kept, deleted ])
    assert_empty WorkflowVersion.where(workflow_id: [ kept, deleted ])
    assert Workflow.exists?(theirs)
    assert_equal [ USER_B ], Outbox.all.map { |row| row.payload.dig("data", "userId") }
    assert DeletedUser.exists?(user_id: USER_A)
  end

  test "is idempotent" do
    UserConsumer.handle(event)
    UserConsumer.handle(event)
    assert_equal 1, DeletedUser.where(user_id: USER_A).count
  end

  test "refuses the remaining access tokens of the deleted user" do
    create_workflow(USER_A)
    UserConsumer.handle(event)

    get "/api/v1/workflows", headers: auth_headers(sub: USER_A)
    assert_response :unauthorized
    post "/api/v1/workflows",
         params: JSON.parse(Rails.root.join("test/fixtures/workflow_payload.json").read).to_json,
         headers: auth_headers(sub: USER_A).merge("Content-Type" => "application/json")
    assert_response :unauthorized
    assert_empty Workflow.where(user_id: USER_A)

    get "/api/v1/workflows", headers: auth_headers(sub: USER_B)
    assert_response :success
  end

  test "rejects invalid messages" do
    [
      "{",
      "[]",
      event.sub("user.deleted", "catalog.announced"),
      event("not-a-uuid"),
      event(USER_A, email: "ada@example.com"),
      event(USER_A, deletedAt: "yesterday")
    ].each do |body|
      assert_raises(UserConsumer::InvalidMessage, body) { UserConsumer.handle(body) }
    end
  end

  test "acks a purge and rejects an invalid message without requeue" do
    channel = FakeChannel.new
    UserConsumer.deliver(channel, 1, event)
    UserConsumer.deliver(channel, 2, "{")
    assert_equal [ 1 ], channel.acks
    assert_equal [ [ 2, false ] ], channel.rejects
  end
end
