package webhooksource

import "net/http"

// VerifyInput carries inbound callback data for source-specific authentication.
type VerifyInput struct {
	Headers  http.Header
	RawBody  []byte
	URLToken string
	Secret   string
}

// WebhookSource verifies provider signatures and extracts delivery metadata.
type WebhookSource interface {
	Verify(in VerifyInput) error
	ParseMeta(headers http.Header, rawBody []byte) (event, deliveryID string, ignore bool)
}

// Registry maps webhook.source values to verification implementations.
var Registry = map[string]WebhookSource{
	"github": githubSource{},
	"linear": linearSource{},
	"custom": customSource{},
}

// Lookup returns the implementation for a stored source name.
func Lookup(source string) (WebhookSource, bool) {
	impl, ok := Registry[source]
	return impl, ok
}

// ErrInvalidSignature is returned when authentication fails.
var ErrInvalidSignature = errInvalidSignature
