require "timeout"

class HealthController < ApplicationController
  CHECK_TIMEOUT = 2

  def live
    render json: { status: "ok" }
  end

  def ready
    checks = { postgres: run_check { postgres }, rabbitmq: run_check { Rabbitmq.check! } }
    ok = checks.values.all?("ok")
    render json: { status: ok ? "ok" : "error", checks: checks }, status: ok ? :ok : :service_unavailable
  end

  private

  def run_check
    Timeout.timeout(CHECK_TIMEOUT) { yield }
    "ok"
  rescue Timeout::Error
    "error: timeout after #{CHECK_TIMEOUT}s"
  rescue StandardError => e
    "error: #{e.class.name.demodulize}: #{e.message.lines.first.to_s.strip.truncate(120)}"
  end

  def postgres
    ActiveRecord::Base.connection_pool.with_connection { |conn| conn.select_value("SELECT 1") }
  rescue StandardError
    # Drop possibly broken connections so the next check reconnects.
    ActiveRecord::Base.connection_pool.disconnect!
    raise
  end
end
