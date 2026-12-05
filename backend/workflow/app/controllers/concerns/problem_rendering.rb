module ProblemRendering
  extend ActiveSupport::Concern

  included do
    rescue_from ApiProblem, with: :render_api_problem
    rescue_from ActiveRecord::RecordNotFound, with: :render_not_found
  end

  private

  def render_api_problem(problem)
    render json: problem.as_json, status: problem.status, content_type: "application/problem+json"
  end

  def render_not_found(_error)
    render_api_problem(ApiProblem.not_found)
  end
end
