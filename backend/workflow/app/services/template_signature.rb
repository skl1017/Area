# Writes the signed file of a workflow template (ADR 0012). The HMAC-SHA256
# covers the exact bytes that come before the `signature` line, so the check at
# import needs no JSON normalization: any changed byte is refused.
module TemplateSignature
  KEY_BYTES = 32

  class InvalidKey < StandardError; end

  module_function

  # Indented: the file is meant to be read. `signature` is always the last field.
  def sign(template)
    signed = "#{JSON.pretty_generate(template).delete_suffix("\n}")},\n"
    %(#{signed}  "signature": "#{OpenSSL::HMAC.hexdigest("SHA256", key, signed)}"\n})
  end

  def key
    bytes = Base64.strict_decode64(ENV.fetch("TEMPLATE_SIGNING_KEY"))
    raise InvalidKey, "TEMPLATE_SIGNING_KEY must be #{KEY_BYTES} bytes" unless bytes.bytesize == KEY_BYTES

    bytes
  rescue ArgumentError
    raise InvalidKey, "TEMPLATE_SIGNING_KEY must be valid base64"
  end
end
