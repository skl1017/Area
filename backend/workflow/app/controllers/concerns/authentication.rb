module Authentication
  extend ActiveSupport::Concern

  included do
    before_action :authenticate!
  end

  private

  def authenticate!
    @current_user_id = verify_bearer_sub!
  rescue JwtVerifier::Error
    raise ApiProblem.unauthorized
  end

  def current_user_id
    @current_user_id || verify_bearer_sub!
  rescue JwtVerifier::Error
    raise ApiProblem.unauthorized
  end

  def verify_bearer_sub!
    header = request.headers["Authorization"].to_s
    unless header.start_with?("Bearer ")
      raise JwtVerifier::Error, "missing bearer"
    end

    token = header.delete_prefix("Bearer ").strip
    raise JwtVerifier::Error, "empty token" if token.blank?

    payload = JwtVerifier.verify!(token)
    sub = payload["sub"]
    raise JwtVerifier::Error, "missing sub" if sub.blank?
    # Account deleted: the token is still valid until it expires, but nothing
    # may be created again for this user.
    raise JwtVerifier::Error, "deleted user" if DeletedUser.exists?(user_id: sub)

    sub
  end
end
