missing = %w[DATABASE_URL AMQP_URL].reject { |name| ENV[name].to_s.strip != "" }
abort "workflow: missing required environment variable(s): #{missing.join(", ")}" if missing.any?
