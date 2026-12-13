module Internal
  class WorkflowVersionsController < ApplicationController
    include ServiceAuthentication

    # A deleted workflow is still served: a run already queued loads its version.
    def show
      user_id = params[:userId]
      if user_id.blank?
        raise ApiProblem.validation_failed(
          [ { location: "query.userId", code: "VALIDATION_FAILED", message: "is required" } ]
        )
      end

      workflow = Workflow.find_by!(id: params[:id], user_id: user_id)
      version = workflow.workflow_versions.find_by!(version: params[:version])
      definition = version.definition
      render json: {
        workflowId: workflow.id,
        version: version.version,
        userId: workflow.user_id,
        trigger: definition["trigger"] || {},
        nodes: definition["nodes"] || [],
        edges: definition["edges"] || []
      }
    end
  end
end
