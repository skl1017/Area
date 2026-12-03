threads_count = ENV.fetch("RAILS_MAX_THREADS", 3).to_i
threads threads_count, threads_count

bind "tcp://0.0.0.0:#{ENV.fetch("PORT", 8080)}"

# Puma shuts down gracefully on SIGTERM.
