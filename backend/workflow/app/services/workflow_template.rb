# The shareable file of a workflow (ENG-TEMPLATES): its latest version, without
# anything that belongs to its owner. Fields are copied from an allowlist, so
# a field added to the definition later is left out until it is listed here.
# Left out: ids of the workflow and of its owner, every connectionId, and the
# inputs the catalog marks `secret` or does not declare.
class WorkflowTemplate
  FORMAT = "area.workflow-template".freeze
  FORMAT_VERSION = 1

  def self.export(workflow)
    catalog = CatalogSnapshot.current
    raise ApiProblem.catalog_unavailable if catalog.nil?
    raise ApiProblem.needs_update if workflow.status == "needs_update"

    new(workflow, catalog.catalog).as_json
  end

  def initialize(workflow, catalog)
    @name = workflow.name
    @definition = workflow.latest_version_record.definition
    @catalog = WorkflowCatalogValidator.node_definitions(catalog)
  end

  def as_json(*)
    {
      "format" => FORMAT,
      "formatVersion" => FORMAT_VERSION,
      "name" => @name,
      "trigger" => instance(@definition["trigger"]),
      "nodes" => @definition["nodes"].map { |node| { "id" => node["id"] }.merge(instance(node)) },
      "edges" => @definition["edges"].map { |edge| edge.slice("from", "to", "branch") }
    }
  end

  private

  def instance(node)
    { "type" => node["type"], "config" => shareable_config(node) }.merge(node.slice("position"))
  end

  # Without its catalog entry, a node's secrets cannot be told apart: refuse.
  def shareable_config(node)
    spec = @catalog[node["type"]]
    raise ApiProblem.needs_update if spec.nil?

    keys = Array(spec["inputs"]).filter_map { |input| input["key"] unless input["secret"] }
    node["config"].slice(*keys)
  end
end
