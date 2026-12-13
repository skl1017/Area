# Every save-time rule, against the catalog the version is saved with. All
# errors are returned at once in a single 422 WORKFLOW_INVALID.
module WorkflowValidator
  module_function

  # catalog is the CatalogSnapshot served, nil before the first announcement.
  def validate!(definition, catalog)
    raise ApiProblem.catalog_unavailable if catalog.nil?

    errors = WorkflowStructureValidator.errors(definition) +
             WorkflowCatalogValidator.errors(definition, catalog.catalog)
    raise ApiProblem.workflow_invalid(errors) if errors.any?

    true
  end
end
