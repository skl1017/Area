package webhooksource

import (
	"crypto/subtle"
	"net/http"
)

type customSource struct{}

func (customSource) Verify(in VerifyInput) error {
	if in.URLToken == "" || in.Secret == "" {
		return errInvalidSignature
	}
	if subtle.ConstantTimeCompare([]byte(in.URLToken), []byte(in.Secret)) != 1 {
		return errInvalidSignature
	}
	return nil
}

func (customSource) ParseMeta(headers http.Header, _ []byte) (event, deliveryID string, ignore bool) {
	event = headers.Get("X-Area-Event")
	if event == "" {
		event = "default"
	}
	deliveryID = headers.Get("X-Area-Delivery")
	if deliveryID == "" {
		deliveryID = headers.Get("Idempotency-Key")
	}
	return event, deliveryID, false
}
