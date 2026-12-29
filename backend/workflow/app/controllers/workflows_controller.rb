class WorkflowsController < ApplicationController
  include Authentication

  def index
    limit = parsed_limit
    scope = Workflow.owned_by(current_user_id).order(updated_at: :desc, id: :desc)
    if params[:cursor].present?
      cursor_time, cursor_id = WorkflowCursor.decode(params[:cursor])
      scope = scope.where(
        "(workflows.updated_at, workflows.id) < (?, ?)",
        cursor_time, cursor_id
      )
    end

    rows = scope.limit(limit + 1).to_a
    has_more = rows.length > limit
    page = rows.first(limit)
    items = page.map { |workflow| WorkflowSerializer.summary(workflow) }
    next_cursor = if has_more
                    last_row = page.last
                    WorkflowCursor.encode(updated_at: last_row.updated_at, id: last_row.id)
    end

    render json: { items: items, nextCursor: next_cursor }
  end

  def show
    render json: WorkflowSerializer.workflow(find_owned_workflow!)
  end

  def create
    body = parsed_body
    WorkflowInputValidator.validate!(body)
    definition = extract_definition(body)
    workflow = Workflow.create_with_version!(
      user_id: current_user_id,
      name: body["name"],
      definition: definition
    )
    response.set_header("Location", "/api/v1/workflows/#{workflow.id}")
    render json: WorkflowSerializer.workflow(workflow), status: :created
  end

  def update
    workflow = find_owned_workflow!
    body = parsed_body
    WorkflowInputValidator.validate!(body)
    definition = extract_definition(body)
    workflow.save_new_version!(name: body["name"], definition: definition)
    render json: WorkflowSerializer.workflow(workflow)
  end

  def destroy
    find_owned_workflow!.soft_delete!
    head :no_content
  end

  def enable
    workflow = find_owned_workflow!
    workflow.enable!
    render json: WorkflowSerializer.workflow(workflow.reload)
  end

  def disable
    workflow = find_owned_workflow!
    workflow.disable!
    render json: WorkflowSerializer.workflow(workflow.reload)
  end

  def test
    workflow = find_owned_workflow!
    payload = parse_optional_body

    trigger_data = payload["triggerData"]
    if trigger_data && !trigger_data.is_a?(Hash)
      raise ApiProblem.validation_failed(
        [ { location: "body.triggerData", code: "VALIDATION_FAILED", message: "must be an object" } ]
      )
    end

    result = WorkflowTestRunner.new(
      workflow: workflow,
      user_id: current_user_id,
      trigger_data: trigger_data
    ).call

    response.set_header("Location", "/api/v1/runs/#{result[:runId]}")
    render json: result, status: :accepted
  end

  # Clients save these exact bytes: the signature covers them.
  def export
    render json: TemplateSignature.sign(WorkflowTemplate.export(find_owned_workflow!))
  end

  # The body is the file itself, not parsed by Rails; the connections of the
  # importer come in the query.
  def import
    workflow = WorkflowImport.create!(
      user_id: current_user_id,
      file: request.raw_post,
      connections: request.query_parameters["connections"]
    )
    response.set_header("Location", "/api/v1/workflows/#{workflow.id}")
    render json: WorkflowSerializer.workflow(workflow), status: :created
  end

  private

  def find_owned_workflow!
    Workflow.owned_by(current_user_id).find(params[:id])
  end

  def parsed_body
    raw = request.raw_post
    JSON.parse(raw)
  rescue JSON::ParserError
    raise ApiProblem.validation_failed(
      [ { location: "body", code: "VALIDATION_FAILED", message: "invalid JSON" } ]
    )
  end

  def parse_optional_body
    raw = request.raw_post
    return {} if raw.blank?

    payload = JSON.parse(raw)
    unless payload.is_a?(Hash)
      raise ApiProblem.validation_failed(
        [ { location: "body", code: "VALIDATION_FAILED", message: "must be a JSON object" } ]
      )
    end
    payload
  rescue JSON::ParserError
    raise ApiProblem.validation_failed(
      [ { location: "body", code: "VALIDATION_FAILED", message: "invalid JSON" } ]
    )
  end

  def extract_definition(body)
    {
      "trigger" => body["trigger"],
      "nodes" => body["nodes"] || [],
      "edges" => body["edges"] || []
    }
  end

  def parsed_limit
    raw = params[:limit]
    return 20 if raw.blank?

    limit = Integer(raw)
    raise ArgumentError if limit < 1 || limit > 100

    limit
  rescue ArgumentError
    raise ApiProblem.validation_failed(
      [ { location: "query.limit", code: "VALIDATION_FAILED", message: "must be between 1 and 100" } ]
    )
  end
end
