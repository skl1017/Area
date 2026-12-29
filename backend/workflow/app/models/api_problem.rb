# RFC 9457 Problem Details with AREA `code` and optional `errors`.
class ApiProblem < StandardError
  attr_reader :status, :code, :title, :detail, :errors

  def initialize(status:, code:, title:, detail: nil, errors: nil)
    @status = status
    @code = code
    @title = title
    @detail = detail
    @errors = errors
    super(title)
  end

  def as_json(*)
    body = {
      type: "/problems/#{code.tr("_", "-").downcase}",
      title: title,
      status: status,
      code: code
    }
    body[:detail] = detail if detail.present?
    body[:errors] = errors if errors.present?
    body
  end

  def self.unauthorized
    new(status: 401, code: "UNAUTHORIZED", title: "Unauthorized")
  end

  def self.forbidden
    new(status: 403, code: "FORBIDDEN", title: "Forbidden")
  end

  def self.not_found
    new(status: 404, code: "NOT_FOUND", title: "Not found")
  end

  def self.validation_failed(errors)
    new(
      status: 422,
      code: "VALIDATION_FAILED",
      title: "Validation failed",
      errors: errors
    )
  end

  def self.needs_update
    new(
      status: 409,
      code: "WORKFLOW_NEEDS_UPDATE",
      title: "Workflow needs update"
    )
  end

  def self.catalog_unavailable
    new(
      status: 503,
      code: "CATALOG_UNAVAILABLE",
      title: "Catalog unavailable",
      detail: "No catalog has been announced by a Worker yet."
    )
  end

  def self.template_signature_invalid
    new(
      status: 422,
      code: "TEMPLATE_SIGNATURE_INVALID",
      title: "Template signature is invalid",
      detail: "The file was modified, or was not exported by this server."
    )
  end

  def self.template_version_unsupported
    new(
      status: 422,
      code: "TEMPLATE_VERSION_UNSUPPORTED",
      title: "Template version is not supported",
      detail: "Export the template again from the workflow."
    )
  end

  def self.workflow_invalid(errors)
    new(
      status: 422,
      code: "WORKFLOW_INVALID",
      title: "Workflow is invalid",
      errors: errors
    )
  end
end
