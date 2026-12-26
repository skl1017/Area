package webhooksource

import (
	"encoding/json"
	"math"
	"net/http"
	"time"
)

type linearSource struct{}

func (linearSource) Verify(in VerifyInput) error {
	if in.URLToken != "" {
		return errInvalidSignature
	}
	if err := verifyHMACHex(in.Secret, in.RawBody, in.Headers.Get("Linear-Signature")); err != nil {
		return err
	}
	if !linearTimestampFresh(in.RawBody) {
		return errInvalidSignature
	}
	return nil
}

func (linearSource) ParseMeta(headers http.Header, _ []byte) (event, deliveryID string, ignore bool) {
	return headers.Get("Linear-Event"), headers.Get("Linear-Delivery"), false
}

func linearTimestampFresh(rawBody []byte) bool {
	var partial struct {
		WebhookTimestamp int64 `json:"webhookTimestamp"`
	}
	if err := json.Unmarshal(rawBody, &partial); err != nil || partial.WebhookTimestamp == 0 {
		return false
	}
	diff := float64(time.Now().UnixMilli() - partial.WebhookTimestamp)
	return math.Abs(diff) <= 60_000
}
