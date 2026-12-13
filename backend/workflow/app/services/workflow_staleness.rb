# Marks needs_update the workflows whose active version no longer matches the
# catalog now served (CatalogCompatibility). Runs inside the transaction that
# stores the catalog, so a failure stores neither and the announcement is retried.
module WorkflowStaleness
  module_function

  # catalog: the catalog now served. previous: the one served before it, nil
  # for the first catalog; it stands in for versions saved without a catalog_hash.
  # Returns the ids of the workflows marked.
  def mark!(catalog, previous: nil)
    current = CatalogCompatibility.node_index(catalog)
    fallback = previous && CatalogCompatibility.node_index(previous)

    # The caller holds the catalog lock, so no version is being saved
    # (CatalogSnapshot.current_for_save). The rows are locked anyway, before the
    # versions are read, against any other write to a workflow.
    workflows = Workflow.not_deleted.where(status: "ready").order(:id).lock.pluck(:id, :active_version)
    return [] if workflows.empty?

    versions = active_versions(workflows)
    baselines = baseline_indexes(versions.values.filter_map(&:catalog_hash).uniq)

    stale = workflows.filter_map do |id, active_version|
      version = versions[[ id, active_version ]]
      next if version.nil?

      baseline = version.catalog_hash ? baselines.fetch(version.catalog_hash, fallback) : fallback
      changes = CatalogCompatibility.breaking_changes(version.definition, baseline, current)
      next if changes.empty?

      Rails.logger.info(
        "workflow #{id} v#{active_version} needs_update: " +
        changes.map { |c| "#{c[:nodeType]} #{c[:reason]}" }.join(", ")
      )
      id
    end

    if stale.any?
      Workflow.where(id: stale).update_all(status: "needs_update", updated_at: Time.current)
    end
    Rails.logger.info("catalog #{catalog["catalogHash"]}: #{stale.size} workflow(s) marked needs_update")
    stale
  end

  # The active version of each workflow, by [workflow_id, version].
  def active_versions(workflows)
    WorkflowVersion.joins(:workflow)
      .where(workflow_id: workflows.map(&:first))
      .where("workflow_versions.version = workflows.active_version")
      .select(:workflow_id, :version, :definition, :catalog_hash)
      .index_by { |v| [ v.workflow_id, v.version ] }
  end

  # Node indexes of the catalogs the versions were saved with, by hash.
  # A hash whose snapshot is gone is left out: the fallback applies.
  def baseline_indexes(hashes)
    return {} if hashes.empty?

    CatalogSnapshot.where(catalog_hash: hashes).pluck(:catalog_hash, :catalog)
      .to_h { |hash, catalog| [ hash, CatalogCompatibility.node_index(catalog) ] }
  end
end
