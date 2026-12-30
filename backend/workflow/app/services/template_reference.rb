# Save-time check of the {{ nodeId.key }} references of a templatable input.
# A port of Validate in shared-node/template (template.go), which the Worker
# uses to resolve them: both replay shared-node/template/testdata/cases.json.
# Only node.key(.key|[index])* is accepted between {{ and }}; nothing is evaluated.
module TemplateReference
  SYNTAX = "SYNTAX"
  NOT_AN_ANCESTOR = "NOT_AN_ANCESTOR"
  UNDECLARED_KEY = "UNDECLARED_KEY"

  IDENT = "[A-Za-z_][A-Za-z0-9_]*"
  INDEX = "(?:0|[1-9][0-9]*)"
  PATH_TAIL = "(?:\\.#{IDENT}|\\[#{INDEX}\\])"
  # Spelled out, as in Go: \s would also match other spaces.
  SPACE = "[ \\t\\r\\n]*"
  REF = /\A#{SPACE}(#{IDENT})\.(#{IDENT}#{PATH_TAIL}*)#{SPACE}\z/
  KEY = /\A#{IDENT}\z/

  Error = Struct.new(:code, :detail)

  module_function

  def template?(value)
    value.is_a?(String) && value.include?("{{")
  end

  # The first error of s, or nil. ancestors is a collection of node ids,
  # declared maps a node id to its keys (full paths, as in Go). objects maps a
  # node id to its keys whose value is an object: the Worker walks any path
  # below them, whose shape the catalog does not describe.
  def validate(s, ancestors, declared, objects = {})
    refs = parse(s)
    return refs if refs.is_a?(Error)

    refs.each do |node, path|
      return Error.new(NOT_AN_ANCESTOR, node) unless ancestors.include?(node)
      next if Array(declared[node]).include?(path)

      head, below = path.split(/[.\[]/, 2)
      next if below && Array(objects[node]).include?(head)

      return Error.new(UNDECLARED_KEY, "#{node}.#{path}")
    end
    nil
  end

  # The [node, path] of every reference, or an Error for a syntax error.
  def parse(s)
    refs = []
    rest = s
    loop do
      open = rest.index("{{")
      return refs if open.nil?

      close = rest.index("}}", open + 2)
      return Error.new(SYNTAX, "unclosed {{") if close.nil?

      inner = rest[(open + 2)...close]
      match = REF.match(inner)
      return Error.new(SYNTAX, "invalid reference #{inner.strip.inspect}") if match.nil?

      refs << [ match[1], match[2] ]
      rest = rest[(close + 2)..]
    end
  end
end
