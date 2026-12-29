require "test_helper"

# Replays the cases of the Go parser (shared-node/template), so the save-time
# check and the Worker agree. Save only refuses SYNTAX, NOT_AN_ANCESTOR and
# UNDECLARED_KEY; MISSING_VALUE is a run-time error.
class TemplateReferenceTest < ActiveSupport::TestCase
  CASES_PATH = Rails.root.join("../shared-node/template/testdata/cases.json").expand_path
  SAVE_CODES = [ TemplateReference::SYNTAX, TemplateReference::NOT_AN_ANCESTOR, TemplateReference::UNDECLARED_KEY ].freeze

  test "replays shared-node/template/testdata/cases.json" do
    skip "#{CASES_PATH} is not available (Docker build context)" unless CASES_PATH.exist?

    suite = JSON.parse(CASES_PATH.read)
    suite.fetch("cases").each do |c|
      error = TemplateReference.validate(c.fetch("template"), suite.fetch("ancestors"), suite.fetch("declared"))
      if SAVE_CODES.include?(c["error"])
        assert_equal c["error"], error&.code, c["name"]
      else
        assert_nil error, c["name"]
      end
    end
  end

  test "an empty reference, a lone brace and a nested tag are syntax errors" do
    [ "{{}}", "{{ trigger. title }}", "{{ {{ trigger.title }} }}", "{{ 1a.b }}" ].each do |template|
      assert_equal TemplateReference::SYNTAX, TemplateReference.validate(template, [ "trigger" ], {})&.code, template
    end
  end

  test "parse lists every reference" do
    assert_equal [ %w[trigger title], %w[node_1 a.b] ], TemplateReference.parse("{{trigger.title}} {{ node_1.a.b }}")
  end

  test "array index under object output is allowed at save" do
    ancestors = [ "trigger" ]
    declared = { "trigger" => [ "body" ] }
    objects = { "trigger" => [ "body" ] }

    assert_nil TemplateReference.validate("{{ trigger.body.labels[0] }}", ancestors, declared, objects)
  end

  test "array index under array output is refused at save" do
    ancestors = [ "trigger" ]
    declared = { "trigger" => [ "labels" ] }
    objects = { "trigger" => [] }

    assert_equal TemplateReference::UNDECLARED_KEY,
      TemplateReference.validate("{{ trigger.labels[0] }}", ancestors, declared, objects)&.code
  end

  test "array index under string output is refused at save" do
    ancestors = [ "trigger" ]
    declared = { "trigger" => [ "title" ] }
    objects = { "trigger" => [] }

    assert_equal TemplateReference::UNDECLARED_KEY,
      TemplateReference.validate("{{ trigger.title[0] }}", ancestors, declared, objects)&.code
  end
end
