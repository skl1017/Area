threads_count = ENV.fetch("RAILS_MAX_THREADS", 3).to_i
threads threads_count, threads_count

bind "tcp://0.0.0.0:#{ENV.fetch("PORT", 8080)}"

# Puma shuts down gracefully on SIGTERM.

# The catalog consumer runs in the server only: never in `rails db:prepare`
# (run by the entrypoint before the migrations) nor in a console.
if ENV["CATALOG_CONSUMER"] == "true"
  after_booted { CatalogConsumer.start! }
  after_stopped { CatalogConsumer.stop! }
end

# Purges the data of deleted accounts (user.deleted). Same rule as above.
if ENV["USER_CONSUMER"] == "true"
  after_booted { UserConsumer.start! }
  after_stopped { UserConsumer.stop! }
end
