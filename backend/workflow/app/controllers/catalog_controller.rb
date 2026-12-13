# Public discovery endpoints. The ETag of both is the catalogHash, so a client
# that sends it back in If-None-Match gets a 304 while the catalog is unchanged.
class CatalogController < ApplicationController
  LOCALES = %w[en fr].freeze
  RETRY_AFTER_SEC = 5

  rescue_from ApiProblem, with: :render_catalog_problem

  # GET /api/v1/catalog
  def show
    serve { |snapshot| snapshot.catalog }
  end

  # GET /api/v1/catalog/i18n/{locale}
  def translations
    locale = params[:locale]
    unless LOCALES.include?(locale)
      raise ApiProblem.validation_failed([
        { location: "path.locale", code: "VALIDATION_FAILED", message: "must be one of #{LOCALES.join(", ")}" }
      ])
    end

    serve { |snapshot| snapshot.translations.fetch(locale, {}) }
  end

  private

  # Reads the hash alone first, so a 304 never loads the catalog.
  def serve
    hash = CatalogSnapshot.current_hash
    raise ApiProblem.catalog_unavailable if hash.nil?

    set_cache_headers(hash)
    return head(:not_modified) if not_modified?(hash)

    # Snapshots are never deleted: the row of a hash read above still exists.
    render json: yield(CatalogSnapshot.find(hash))
  end

  def set_cache_headers(hash)
    response.headers["ETag"] = %("#{hash}")
    response.headers["Cache-Control"] = "no-cache"
  end

  # Weak comparison (RFC 9110, 13.1.2): W/ is ignored, * matches any catalog.
  def not_modified?(hash)
    header = request.headers["If-None-Match"].to_s
    return false if header.blank?

    tags = header.split(",").map { |tag| tag.strip.delete_prefix("W/") }
    tags.include?("*") || tags.include?(%("#{hash}"))
  end

  def render_catalog_problem(problem)
    response.headers["Retry-After"] = RETRY_AFTER_SEC.to_s if problem.status == 503
    render_api_problem(problem)
  end
end
