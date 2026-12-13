# Builds /about.json, the format required by the AREA subject, from a stored
# catalog: triggers are the actions, reactions the reactions; conditions are left out.
class AboutDocument
  def initialize(snapshot, host:, now: Time.current)
    @snapshot = snapshot
    @host = host
    @now = now
  end

  def as_json(*)
    { client: { host: @host }, server: { current_time: @now.to_i, services: services } }
  end

  private

  def services
    return [] if @snapshot.nil?

    @snapshot.catalog.fetch("services", []).filter_map do |service|
      nodes = service.fetch("nodes", [])
      actions = entries(nodes, "trigger")
      reactions = entries(nodes, "reaction")
      next if actions.empty? && reactions.empty?

      { name: service["id"], actions: actions, reactions: reactions }
    end
  end

  def entries(nodes, kind)
    nodes.select { |node| node["kind"] == kind }.map do |node|
      { name: node["type"].to_s.split(".", 2).last, description: label(node["descriptionKey"]) }
    end
  end

  def label(key)
    english.fetch(key, key.to_s)
  end

  def english
    @english ||= @snapshot.translations.fetch("en", {})
  end
end
