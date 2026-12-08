class WorkflowCursor
  def self.encode(updated_at:, id:)
    payload = { u: updated_at.utc.iso8601(6), i: id }
    Base64.urlsafe_encode64(payload.to_json, padding: false)
  end

  def self.decode(cursor)
    json = Base64.urlsafe_decode64(pad(cursor))
    data = JSON.parse(json)
    [ Time.iso8601(data.fetch("u")), data.fetch("i") ]
  rescue ArgumentError, JSON::ParserError, KeyError, TypeError
    raise ApiProblem.validation_failed(
      [ { location: "query.cursor", code: "VALIDATION_FAILED", message: "invalid cursor" } ]
    )
  end

  def self.pad(cursor)
    padding = (4 - (cursor.length % 4)) % 4
    cursor + ("=" * padding)
  end
  private_class_method :pad
end
