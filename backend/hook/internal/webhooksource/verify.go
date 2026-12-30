package webhooksource

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
)

var errInvalidSignature = errors.New("invalid webhook signature")

func hmacSHA256Hex(secret string, rawBody []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write(rawBody)
	return hex.EncodeToString(mac.Sum(nil))
}

func verifyHMACHex(secret string, rawBody []byte, headerHex string) error {
	if headerHex == "" {
		return errInvalidSignature
	}
	expected := hmacSHA256Hex(secret, rawBody)
	expectedBuf, err1 := hex.DecodeString(expected)
	providedBuf, err2 := hex.DecodeString(strings.TrimSpace(headerHex))
	if err1 != nil || err2 != nil || len(expectedBuf) != len(providedBuf) {
		return errInvalidSignature
	}
	if !hmac.Equal(expectedBuf, providedBuf) {
		return errInvalidSignature
	}
	return nil
}

func verifyPrefixedSHA256(secret string, rawBody []byte, header string) error {
	const prefix = "sha256="
	if !strings.HasPrefix(header, prefix) {
		return errInvalidSignature
	}
	return verifyHMACHex(secret, rawBody, strings.TrimPrefix(header, prefix))
}
