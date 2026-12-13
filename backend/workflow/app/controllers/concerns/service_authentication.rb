# Accepts only a service token of the Worker with the scope workflows:read.
module ServiceAuthentication
  extend ActiveSupport::Concern

  AUDIENCE = "workflow-service".freeze
  CLIENT = "svc:worker".freeze
  SCOPE = "workflows:read".freeze

  included do
    before_action :authenticate_service!
  end

  private

  def authenticate_service!
    header = request.headers["Authorization"].to_s
    raise ApiProblem.unauthorized unless header.start_with?("Bearer ")

    claims = JwtVerifier.verify!(header.delete_prefix("Bearer ").strip, audience: AUDIENCE)
    scopes = claims["scope"].to_s.split
    raise ApiProblem.forbidden unless claims["sub"] == CLIENT && scopes.include?(SCOPE)
  rescue JwtVerifier::Error
    raise ApiProblem.unauthorized
  end
end
