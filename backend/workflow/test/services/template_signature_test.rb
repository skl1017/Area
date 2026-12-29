require "test_helper"

class TemplateSignatureTest < ActiveSupport::TestCase
  TEMPLATE = {
    "format" => "area.workflow-template", "formatVersion" => 1,
    "name" => "Été \"signature\": \"x\"", "nodes" => [], "edges" => []
  }.freeze

  def with_key(value)
    previous = ENV["TEMPLATE_SIGNING_KEY"]
    ENV["TEMPLATE_SIGNING_KEY"] = value
    yield
  ensure
    ENV["TEMPLATE_SIGNING_KEY"] = previous
  end

  # The bytes before the last line that holds the signature, and the signature.
  def split(file)
    file.match(/\A(.*,\n)  "signature": "(\h{64})"\n\}\z/m).captures
  end

  test "adds the signature last and changes nothing else" do
    parsed = JSON.parse(TemplateSignature.sign(TEMPLATE))

    assert_equal "signature", parsed.keys.last
    assert_equal TEMPLATE, parsed.except("signature")
  end

  test "signs the exact bytes before the signature with the configured key" do
    signed, signature = split(TemplateSignature.sign(TEMPLATE))
    key = Base64.strict_decode64(ENV.fetch("TEMPLATE_SIGNING_KEY"))

    assert_equal OpenSSL::HMAC.hexdigest("SHA256", key, signed), signature
  end

  # Fixed vector, computed outside Ruby: files already shared must stay valid.
  test "keeps the same output for the same key and template" do
    with_key(Base64.strict_encode64("k" * 32)) do
      assert_equal "aa814e314cd33df17243789a75b56fd2f6f616f66a7278e0be4c80fcdb862d9f", split(TemplateSignature.sign(TEMPLATE)).last
    end
  end

  test "depends on the content and on the key" do
    signature = split(TemplateSignature.sign(TEMPLATE)).last

    assert_not_equal signature, split(TemplateSignature.sign(TEMPLATE.merge("name" => "Ete"))).last
    with_key(Base64.strict_encode64("k" * 32)) do
      assert_not_equal signature, split(TemplateSignature.sign(TEMPLATE)).last
    end
  end

  test "verifies the file it signed and gives back the document" do
    assert_equal TEMPLATE, TemplateSignature.verify!(TemplateSignature.sign(TEMPLATE).b)
  end

  test "the previous key is accepted on verification" do
    old = with_key(Base64.strict_encode64("a" * 32)) { TemplateSignature.sign(TEMPLATE) }

    with_key(Base64.strict_encode64("b" * 32)) do
      assert_raises(ApiProblem) { TemplateSignature.verify!(old) }
      begin
        ENV["TEMPLATE_SIGNING_KEY_PREVIOUS"] = Base64.strict_encode64("a" * 32)
        assert_equal TEMPLATE, TemplateSignature.verify!(old)
        assert_not_equal old, TemplateSignature.sign(TEMPLATE)
      ensure
        ENV.delete("TEMPLATE_SIGNING_KEY_PREVIOUS")
      end
    end
  end

  test "refuses a key that is not 32 bytes of base64" do
    [ "", "not base64!", Base64.strict_encode64("short") ].each do |value|
      with_key(value) { assert_raises(TemplateSignature::InvalidKey) { TemplateSignature.key } }
    end
  end
end
