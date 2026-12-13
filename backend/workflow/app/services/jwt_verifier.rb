# Verifies the EdDSA JWTs of auth-service: user access tokens (audience
# area-api) and service tokens (audience workflow-service).
module JwtVerifier
  LEEWAY = 30

  class Error < StandardError; end

  def self.verify!(token, audience: ENV.fetch("JWT_AUDIENCE"))
    raise Error, "missing token" if token.blank?

    header = JWT.decode(token, nil, false).last
    kid = header["kid"]
    raise Error, "missing kid" if kid.blank?

    key = Jwks.public_key_for(kid)
    payload, = JWT.decode(
      token,
      key,
      true,
      {
        algorithm: "EdDSA",
        iss: ENV.fetch("JWT_ISSUER"),
        verify_iss: true,
        aud: audience,
        verify_aud: true,
        exp_leeway: LEEWAY
      }
    )
    payload
  rescue Jwks::KeyNotFound, Jwks::FetchError => e
    raise Error, e.message
  rescue JWT::DecodeError => e
    raise Error, e.message
  end
end
