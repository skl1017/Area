package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
	jwkslib "github.com/s12v/go-jwks"
)

const issuer = "http://issuer:8080"

func token(t *testing.T) string {
	res, err := http.Get(issuer + "/token")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(res.Body)
	return string(b)
}

// The library used by the JWKS spike (s12v/go-jwks, go-jose v2 underneath).
func TestEdDSAWithSpikeLibrary(t *testing.T) {
	c := jwkslib.NewDefaultClient(jwkslib.NewWebSource(issuer+"/.well-known/jwks.json", &http.Client{Timeout: 5 * time.Second}), time.Minute, time.Hour)
	key, err := c.GetSignatureKey(context.Background(), "ed-1")
	if err != nil {
		t.Fatalf("s12v/go-jwks cannot load the Ed25519 key: %v", err)
	}
	t.Logf("s12v/go-jwks loaded key %s (%T)", key.KeyID, key.Key)
}

// go-jose v4 directly: what area-auth-lib would wrap.
func TestEdDSAWithGoJoseV4(t *testing.T) {
	res, err := http.Get(issuer + "/.well-known/jwks.json")
	if err != nil {
		t.Fatal(err)
	}
	var set jose.JSONWebKeySet
	b, _ := io.ReadAll(res.Body)
	if err := json.Unmarshal(b, &set); err != nil {
		t.Fatal(err)
	}
	raw := token(t)
	tok, err := jwt.ParseSigned(raw, []jose.SignatureAlgorithm{jose.EdDSA}) // algorithm allow-list is mandatory in v4
	if err != nil {
		t.Fatal(err)
	}
	keys := set.Key(tok.Headers[0].KeyID)
	if len(keys) != 1 {
		t.Fatal("kid not found")
	}
	var claims jwt.Claims
	if err := tok.Claims(keys[0].Key, &claims); err != nil {
		t.Fatal(err)
	}
	if err := claims.Validate(jwt.Expected{Issuer: issuer, AnyAudience: jwt.Audience{"area"}, Time: time.Now()}); err != nil {
		t.Fatal(err)
	}
	if _, err := jwt.ParseSigned(raw, []jose.SignatureAlgorithm{jose.RS256}); err == nil {
		t.Fatal("RS256-only allow-list should refuse an EdDSA token")
	}
	t.Logf("token of %d bytes verified, sub=%s", len(raw), claims.Subject)
}
