# Writes and checks the signed file of a workflow template (ADR 0012). The HMAC-SHA256
# covers the exact bytes that come before the `signature` line, so the check at
# import needs no JSON normalization: any changed byte is refused.
module TemplateSignature
  KEY_BYTES = 32
  SIGNING_KEY = "TEMPLATE_SIGNING_KEY".freeze
  # Only accepted on import, during a key rotation. Never signs.
  PREVIOUS_KEY = "TEMPLATE_SIGNING_KEY_PREVIOUS".freeze
  # The last line and the closing brace; everything before them is signed.
  TAIL = /\A  "signature": "([0-9a-f]{64})"\n\}\z/n
  TAIL_LENGTH = %(  "signature": "#{"0" * 64}"\n}).bytesize

  class InvalidKey < StandardError; end

  module_function

  # Indented: the file is meant to be read. `signature` is always the last field.
  def sign(template)
    signed = "#{JSON.pretty_generate(template).delete_suffix("\n}")},\n"
    %(#{signed}  "signature": "#{OpenSSL::HMAC.hexdigest("SHA256", key, signed)}"\n})
  end

  # The document of a file signed here, without its signature.
  def verify!(file)
    bytes = file.to_s.b
    length = [ bytes.bytesize - TAIL_LENGTH, 0 ].max
    signed = bytes.byteslice(0, length)
    signature = TAIL.match(bytes.byteslice(length..))&.[](1)
    valid = signature && signed.end_with?(",\n") && keys.any? do |secret|
      ActiveSupport::SecurityUtils.secure_compare(OpenSSL::HMAC.hexdigest("SHA256", secret, signed), signature)
    end
    raise ApiProblem.template_signature_invalid unless valid

    JSON.parse("#{signed.delete_suffix(",\n")}\n}".force_encoding(Encoding::UTF_8))
  end

  def keys
    [ key, (key(PREVIOUS_KEY) if ENV[PREVIOUS_KEY].present?) ].compact
  end

  def key(name = SIGNING_KEY)
    bytes = Base64.strict_decode64(ENV.fetch(name))
    raise InvalidKey, "#{name} must be #{KEY_BYTES} bytes" unless bytes.bytesize == KEY_BYTES

    bytes
  rescue ArgumentError
    raise InvalidKey, "#{name} must be valid base64"
  end
end
