require "json"
require "time"

# One JSON object per line. A Hash message is merged into the line.
class JsonLogFormatter
  def call(severity, time, _progname, message)
    line = { time: time.utc.iso8601(3), level: severity.downcase }
    case message
    when Hash then line.merge!(message)
    when Exception then line[:msg] = "#{message.class}: #{message.message}"
    else line[:msg] = message.to_s
    end
    "#{JSON.generate(line)}\n"
  end
end
