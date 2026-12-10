# Fetches and caches JWKS keys for EdDSA JWT verification.
module Jwks
  CACHE_TTL = 10.minutes
  REFRESH_COOLDOWN = 1.minute

  class FetchError < StandardError; end
  class KeyNotFound < StandardError; end

  MUTEX = Mutex.new

  class << self
    # Test-only: { "keys" => [ JWK hashes ] }
    attr_accessor :test_jwks

    def public_key_for(kid)
      key = cached_keys[kid]
      return key if key

      refresh_if_allowed!
      key = cached_keys[kid]
      return key if key

      raise KeyNotFound, "unknown kid: #{kid}"
    end

    def reset_cache!
      MUTEX.synchronize do
        @cached_keys = nil
        @cached_at = nil
      end
    end

    private

    def cached_keys
      MUTEX.synchronize do
        if @cached_keys.nil? || cache_expired?
          load_keys!
        end
        @cached_keys
      end
    end

    def cache_expired?
      @cached_at.nil? || @cached_at < CACHE_TTL.ago
    end

    def refresh_if_allowed!
      MUTEX.synchronize do
        return if @last_refresh_at && @last_refresh_at > REFRESH_COOLDOWN.ago

        @last_refresh_at = Time.current
        load_keys!
      end
    end

    def load_keys!
      document = test_jwks || fetch_document
      keys = {}
      document.fetch("keys", []).each do |entry|
        jwk = entry.transform_keys(&:to_s)
        kid = jwk["kid"]
        next if kid.blank?

        imported = JWT::JWK.import(jwk)
        keys[kid] = imported.respond_to?(:verify_key) ? imported.verify_key : imported.public_key
      end
      @cached_keys = keys
      @cached_at = Time.current
    end

    def fetch_document
      uri = URI(ENV.fetch("JWKS_URL"))
      response = Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", open_timeout: 2, read_timeout: 2) do |http|
        http.get(uri.request_uri)
      end
      unless response.is_a?(Net::HTTPSuccess)
        raise FetchError, "JWKS request failed: #{response.code}"
      end

      JSON.parse(response.body)
    rescue JSON::ParserError => e
      raise FetchError, "invalid JWKS JSON: #{e.message}"
    rescue SocketError, Errno::ECONNREFUSED, Net::OpenTimeout, Net::ReadTimeout => e
      raise FetchError, "JWKS unreachable: #{e.message}"
    end
  end
end
