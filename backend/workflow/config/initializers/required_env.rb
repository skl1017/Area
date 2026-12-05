required = %w[DATABASE_URL AMQP_URL JWKS_URL JWT_ISSUER JWT_AUDIENCE]
missing = required.reject { |name| ENV[name].to_s.strip != "" }
abort "workflow: missing required environment variable(s): #{missing.join(", ")}" if missing.any?
