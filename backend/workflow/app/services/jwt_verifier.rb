# Verifies user access tokens (EdDSA, audience area-api).
module JwtVerifier
  LEEWAY = 30

  class Error < StandardError; end

  def self.verify!(token)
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
        aud: ENV.fetch("JWT_AUDIENCE"),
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
