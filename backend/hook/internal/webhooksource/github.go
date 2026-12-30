package webhooksource

import (
	"net/http"
	"strings"
)

type githubSource struct{}

func (githubSource) Verify(in VerifyInput) error {
	if in.URLToken != "" {
		return errInvalidSignature
	}
	return verifyPrefixedSHA256(in.Secret, in.RawBody, in.Headers.Get("X-Hub-Signature-256"))
}

func (githubSource) ParseMeta(headers http.Header, _ []byte) (event, deliveryID string, ignore bool) {
	event = headers.Get("X-GitHub-Event")
	deliveryID = headers.Get("X-GitHub-Delivery")
	if strings.EqualFold(event, "ping") {
		return event, deliveryID, true
	}
	return event, deliveryID, false
}
