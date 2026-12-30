package webhooksource_test

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/rayan-ouer/Area/backend/hook/internal/webhooksource"
)

func TestGitHubVerifyAndParseMeta(t *testing.T) {
	src, ok := webhooksource.Lookup("github")
	if !ok {
		t.Fatal("missing github source")
	}
	secret := "abcdefghijklmnop"
	body := []byte(`{"zen":"test"}`)
	hdr := http.Header{}
	hdr.Set("X-Hub-Signature-256", signPrefixed(secret, body))
	hdr.Set("X-GitHub-Event", "issues")
	hdr.Set("X-GitHub-Delivery", "delivery-1")

	in := webhooksource.VerifyInput{Headers: hdr, RawBody: body, Secret: secret}
	if err := src.Verify(in); err != nil {
		t.Fatalf("verify: %v", err)
	}
	ev, del, ignore := src.ParseMeta(hdr, body)
	if ignore || ev != "issues" || del != "delivery-1" {
		t.Fatalf("meta: %q %q ignore=%v", ev, del, ignore)
	}

	hdr.Set("X-GitHub-Event", "ping")
	_, _, ignore = src.ParseMeta(hdr, body)
	if !ignore {
		t.Fatal("ping should be ignored")
	}

	hdr.Set("X-GitHub-Event", "issues")
	hdr.Set("X-Hub-Signature-256", "sha256=deadbeef")
	if err := src.Verify(in); err == nil {
		t.Fatal("expected bad signature")
	}

	in.URLToken = "leaked-token"
	if err := src.Verify(in); err == nil {
		t.Fatal("github must reject URL token path")
	}
}

func TestLinearVerifyTimestamp(t *testing.T) {
	src, ok := webhooksource.Lookup("linear")
	if !ok {
		t.Fatal("missing linear source")
	}
	secret := "abcdefghijklmnop"
	ts := time.Now().UnixMilli()
	body, _ := json.Marshal(map[string]any{
		"action":           "create",
		"webhookTimestamp": ts,
	})
	hdr := http.Header{}
	hdr.Set("Linear-Signature", hmacSHA256Hex(secret, body))
	hdr.Set("Linear-Event", "Issue")
	hdr.Set("Linear-Delivery", "uuid-here")

	in := webhooksource.VerifyInput{Headers: hdr, RawBody: body, Secret: secret}
	if err := src.Verify(in); err != nil {
		t.Fatalf("verify: %v", err)
	}

	stale, _ := json.Marshal(map[string]any{"webhookTimestamp": ts - 120_000})
	hdr.Set("Linear-Signature", hmacSHA256Hex(secret, stale))
	in.RawBody = stale
	if err := src.Verify(in); err == nil {
		t.Fatal("expected stale timestamp rejection")
	}

	in.URLToken = "leaked-token"
	in.RawBody = body
	hdr.Set("Linear-Signature", hmacSHA256Hex(secret, body))
	if err := src.Verify(in); err == nil {
		t.Fatal("linear must reject URL token path")
	}
}

func TestCustomVerifyURLToken(t *testing.T) {
	src, ok := webhooksource.Lookup("custom")
	if !ok {
		t.Fatal("missing custom source")
	}
	secret := "abcdefghijklmnop"
	body := []byte(`{"ok":true}`)

	if err := src.Verify(webhooksource.VerifyInput{Secret: secret, RawBody: body}); err == nil {
		t.Fatal("expected rejection when URL token is absent")
	}

	if err := src.Verify(webhooksource.VerifyInput{
		URLToken: "wrong-token",
		Secret:   secret,
		RawBody:  body,
	}); err == nil {
		t.Fatal("expected rejection for wrong URL token")
	}

	if err := src.Verify(webhooksource.VerifyInput{
		URLToken: secret,
		Secret:   secret,
		RawBody:  body,
	}); err != nil {
		t.Fatalf("verify: %v", err)
	}

	hdr := http.Header{}
	hdr.Set("X-Area-Event", "demo")
	hdr.Set("X-Area-Delivery", "d-1")
	ev, del, ignore := src.ParseMeta(hdr, body)
	if ignore || ev != "demo" || del != "d-1" {
		t.Fatalf("meta: %q %q ignore=%v", ev, del, ignore)
	}

	ev, del, ignore = src.ParseMeta(http.Header{}, body)
	if ignore || ev != "default" || del != "" {
		t.Fatalf("meta defaults: %q %q", ev, del)
	}
}

func signPrefixed(secret string, body []byte) string {
	return "sha256=" + hmacSHA256Hex(secret, body)
}

func hmacSHA256Hex(secret string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}
