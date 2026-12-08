ENV["RAILS_ENV"] ||= "test"
ENV["DATABASE_URL"] ||= "postgres://workflow_svc:dev-workflow@localhost:5432/workflow_db"
ENV["AMQP_URL"] ||= "amqp://area:area@localhost:5672/"
ENV["JWKS_URL"] ||= "http://localhost:9999/jwks"
ENV["JWT_ISSUER"] ||= "https://area.local/auth"
ENV["JWT_AUDIENCE"] ||= "area-api"
ENV["SECRET_KEY_BASE"] ||= "test-secret-key-base-test-secret-key-base"

require_relative "../config/environment"
require "rails/test_help"
module AuthTestHelper
  TEST_KID = "test-ed25519"

  module_function

  def signing_key
    @signing_key ||= Ed25519::SigningKey.generate
  end

  def signing_jwk
    @signing_jwk ||= JWT::EdDSA::JWK::OKP.new(
      signing_key,
      { kid: TEST_KID, use: "sig", alg: "EdDSA" }
    )
  end

  def install_jwks!
    Jwks.test_jwks = { "keys" => [ signing_jwk.export ] }
    Jwks.reset_cache!
  end

  def bearer_token(sub:)
    payload = {
      sub: sub,
      iss: ENV.fetch("JWT_ISSUER"),
      aud: ENV.fetch("JWT_AUDIENCE"),
      exp: 1.hour.from_now.to_i
    }
    JWT.encode(payload, signing_key, "EdDSA", { kid: TEST_KID })
  end

  def auth_headers(sub:)
    { "Authorization" => "Bearer #{bearer_token(sub:)}" }
  end
end

class ActiveSupport::TestCase
  parallelize(workers: 1)

  setup do
    Outbox.delete_all
    WorkflowVersion.delete_all
    Workflow.delete_all
  end
end

class ActionDispatch::IntegrationTest
  include Committee::Rails::Test::Methods

  setup do
    AuthTestHelper.install_jwks!
  end

  def committee_options
    @committee_options ||= {
      schema_path: Rails.root.join("../../doc/api/v0/workflow.openapi.yaml").expand_path.to_s,
      prefix: "",
      validate_success_only: true
    }
  end

  def assert_response_schema_confirm(status = response.status)
    return super unless File.exist?(committee_options[:schema_path])

    super(status)
  end
end
