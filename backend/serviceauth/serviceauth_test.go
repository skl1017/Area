package serviceauth

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const (
	issuer = "http://localhost"
	secret = "dev-worker-secret" //nolint:gosec // dev secret of the fake auth-service
)

// fakeAuth plays auth-service: a JWKS and the client_credentials endpoint.
type fakeAuth struct {
	t   *testing.T
	srv *httptest.Server

	mu   sync.Mutex
	kid  string
	priv ed25519.PrivateKey
	// Keys published in the JWKS, by kid.
	published map[string]ed25519.PublicKey

	jwksCalls  atomic.Int32
	tokenCalls atomic.Int32
}

func newFakeAuth(t *testing.T) *fakeAuth {
	t.Helper()
	a := &fakeAuth{t: t, published: map[string]ed25519.PublicKey{}}
	a.rotate("key-1")
	mux := http.NewServeMux()
	mux.HandleFunc("GET /.well-known/jwks.json", a.jwks)
	mux.HandleFunc("POST /internal/oauth/token", a.token)
	a.srv = httptest.NewServer(mux)
	t.Cleanup(a.srv.Close)
	return a
}

// rotate signs with a new key from now on and publishes it.
func (a *fakeAuth) rotate(kid string) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		a.t.Fatal(err)
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	a.kid, a.priv, a.published[kid] = kid, priv, pub
}

func (a *fakeAuth) jwks(w http.ResponseWriter, _ *http.Request) {
	a.jwksCalls.Add(1)
	a.mu.Lock()
	defer a.mu.Unlock()
	keys := []map[string]string{}
	for kid, pub := range a.published {
		keys = append(keys, map[string]string{
			"kty": "OKP", "crv": "Ed25519", "alg": "EdDSA", "use": "sig",
			"kid": kid, "x": base64.RawURLEncoding.EncodeToString(pub),
		})
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"keys": keys})
}

// token answers like auth-service: Basic credentials, form body.
func (a *fakeAuth) token(w http.ResponseWriter, r *http.Request) {
	a.tokenCalls.Add(1)
	id, pw, ok := r.BasicAuth()
	if !ok || id != "worker" || pw != secret || r.PostFormValue("grant_type") != "client_credentials" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":"invalid_client"}`))
		return
	}
	scope := r.PostFormValue("scope")
	jwt := a.sign(nil, map[string]any{
		"iss": issuer, "sub": "svc:" + id, "aud": r.PostFormValue("audience"), "scope": scope,
		"iat": time.Now().Unix(), "exp": time.Now().Add(5 * time.Minute).Unix(),
	})
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"access_token": jwt, "token_type": "Bearer", "expires_in": 300, "scope": scope,
	})
}

// sign builds a JWT with the current key; header overrides the default one.
func (a *fakeAuth) sign(header, claims map[string]any) string {
	a.mu.Lock()
	defer a.mu.Unlock()
	if header == nil {
		header = map[string]any{"alg": "EdDSA", "typ": "JWT", "kid": a.kid}
	}
	h, _ := json.Marshal(header)
	c, _ := json.Marshal(claims)
	input := base64.RawURLEncoding.EncodeToString(h) + "." + base64.RawURLEncoding.EncodeToString(c)
	return input + "." + base64.RawURLEncoding.EncodeToString(ed25519.Sign(a.priv, []byte(input)))
}

func (a *fakeAuth) verifier(t *testing.T, audience string) *Verifier {
	t.Helper()
	v, err := NewVerifier(VerifierConfig{
		JWKSURL: a.srv.URL + "/.well-known/jwks.json", Issuer: issuer, Audience: audience,
	})
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func (a *fakeAuth) clientConfig(audience, scope string) ClientConfig {
	return ClientConfig{
		TokenURL: a.srv.URL + "/internal/oauth/token", ClientID: "worker", ClientSecret: secret,
		Audience: audience, Scopes: []string{scope},
	}
}

func validClaims() map[string]any {
	return map[string]any{
		"iss": issuer, "sub": "svc:worker", "aud": "connector-service", "scope": "credentials:read",
		"exp": time.Now().Add(time.Minute).Unix(),
	}
}

// The Worker gets a service token and the target service accepts it.
func TestWorkerCallsAnInternalRoute(t *testing.T) {
	auth := newFakeAuth(t)
	verifier := auth.verifier(t, "connector-service")
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		claims, err := verifier.Verify(r.Context(), r.Header.Get("Authorization"))
		if err == nil {
			err = claims.Authorize("worker", "credentials:read")
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusUnauthorized)
		}
	}))
	t.Cleanup(target.Close)

	client, err := NewClient(context.Background(), auth.clientConfig("connector-service", "credentials:read"))
	if err != nil {
		t.Fatal(err)
	}
	for range 3 {
		resp, err := client.Post(target.URL, "application/json", strings.NewReader("{}"))
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want 200", resp.StatusCode)
		}
	}
	if n := auth.tokenCalls.Load(); n != 1 {
		t.Errorf("token requested %d times, want 1 (cached)", n)
	}
	if n := auth.jwksCalls.Load(); n != 1 {
		t.Errorf("JWKS downloaded %d times, want 1 (cached)", n)
	}
}

func TestTokenSourceWithWrongSecret(t *testing.T) {
	auth := newFakeAuth(t)
	cfg := auth.clientConfig("connector-service", "credentials:read")
	cfg.ClientSecret = "nope"
	ts, err := TokenSource(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ts.Token(); err == nil || !strings.Contains(err.Error(), "invalid_client") {
		t.Fatalf("err = %v, want invalid_client", err)
	}
}

func TestClientConfigRequiresEveryField(t *testing.T) {
	if _, err := NewClient(context.Background(), ClientConfig{TokenURL: "http://auth"}); err == nil { //nolint:gosec // no credentials
		t.Fatal("incomplete config accepted")
	}
}

func TestVerifyRejects(t *testing.T) {
	auth := newFakeAuth(t)
	verifier := auth.verifier(t, "connector-service")
	with := func(key string, value any) string {
		claims := validClaims()
		if value == nil {
			delete(claims, key)
		} else {
			claims[key] = value
		}
		return "Bearer " + auth.sign(nil, claims)
	}
	valid := auth.sign(nil, validClaims())

	cases := map[string]string{
		"no header":       "",
		"basic scheme":    "Basic " + valid,
		"two segments":    "Bearer a.b",
		"other audience":  with("aud", "workflow-service"),
		"other issuer":    with("iss", "http://evil"),
		"expired":         with("exp", time.Now().Add(-time.Second).Unix()),
		"no expiry":       with("exp", nil),
		"not yet valid":   with("nbf", time.Now().Add(time.Minute).Unix()),
		"no subject":      with("sub", nil),
		"tampered claims": "Bearer " + strings.Split(valid, ".")[0] + "." + strings.Split(with("sub", "svc:x"), ".")[1] + "." + strings.Split(valid, ".")[2],
		"alg none":        "Bearer " + auth.sign(map[string]any{"alg": "none", "kid": "key-1"}, validClaims()),
		"unknown kid":     "Bearer " + auth.sign(map[string]any{"alg": "EdDSA", "kid": "key-x"}, validClaims()),
	}
	for name, header := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := verifier.Verify(context.Background(), header); !errors.Is(err, ErrInvalidToken) {
				t.Fatalf("err = %v, want ErrInvalidToken", err)
			}
		})
	}

	if _, err := verifier.Verify(context.Background(), "bearer "+valid); err != nil {
		t.Fatalf("valid token with lowercase scheme: %v", err)
	}
}

func TestAudienceArray(t *testing.T) {
	auth := newFakeAuth(t)
	claims := validClaims()
	claims["aud"] = []string{"workflow-service", "connector-service"}
	if _, err := auth.verifier(t, "connector-service").VerifyToken(context.Background(), auth.sign(nil, claims)); err != nil {
		t.Fatal(err)
	}
}

func TestAuthorize(t *testing.T) {
	claims := Claims{Subject: "svc:worker", Scopes: []string{"credentials:read", "workflows:read"}}
	if err := claims.Authorize("worker", "workflows:read"); err != nil {
		t.Errorf("worker with its scope: %v", err)
	}
	if err := claims.Authorize("worker", "credentials:write"); !errors.Is(err, ErrForbidden) {
		t.Errorf("missing scope: err = %v, want ErrForbidden", err)
	}
	if err := claims.Authorize("hook", "credentials:read"); !errors.Is(err, ErrForbidden) {
		t.Errorf("other client: err = %v, want ErrForbidden", err)
	}
	user := Claims{Subject: "0193a000-0000-7000-8000-000000000002", Scopes: []string{"credentials:read"}}
	if err := user.Authorize("worker", "credentials:read"); !errors.Is(err, ErrForbidden) {
		t.Errorf("user token: err = %v, want ErrForbidden", err)
	}
}

// After a key rotation, an unknown kid triggers one new download; forged kids
// then hit the cooldown instead of auth-service.
func TestKeyRotationAndRefetchCooldown(t *testing.T) {
	auth := newFakeAuth(t)
	verifier := auth.verifier(t, "connector-service")
	now := time.Now()
	verifier.now = func() time.Time { return now }
	ctx := context.Background()

	if _, err := verifier.VerifyToken(ctx, auth.sign(nil, validClaims())); err != nil {
		t.Fatal(err)
	}
	// Rotations are rarer than the cooldown: a download within it is refused.
	now = now.Add(jwksRefetchCooldown)
	auth.rotate("key-2")
	if _, err := verifier.VerifyToken(ctx, auth.sign(nil, validClaims())); err != nil {
		t.Fatalf("token signed with the new key: %v", err)
	}
	if n := auth.jwksCalls.Load(); n != 2 {
		t.Fatalf("JWKS downloaded %d times, want 2", n)
	}

	forged := auth.sign(map[string]any{"alg": "EdDSA", "kid": "forged"}, validClaims())
	for range 5 {
		if _, err := verifier.VerifyToken(ctx, forged); !errors.Is(err, ErrInvalidToken) {
			t.Fatalf("err = %v, want ErrInvalidToken", err)
		}
	}
	if n := auth.jwksCalls.Load(); n != 2 {
		t.Fatalf("JWKS downloaded %d times during the cooldown, want 2", n)
	}

	now = now.Add(jwksRefetchCooldown)
	_, _ = verifier.VerifyToken(ctx, forged)
	if n := auth.jwksCalls.Load(); n != 3 {
		t.Fatalf("JWKS downloaded %d times after the cooldown, want 3", n)
	}
}

func TestJWKSUnavailable(t *testing.T) {
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	t.Cleanup(down.Close)
	auth := newFakeAuth(t)
	verifier, err := NewVerifier(VerifierConfig{JWKSURL: down.URL, Issuer: issuer, Audience: "connector-service"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := verifier.VerifyToken(context.Background(), auth.sign(nil, validClaims())); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("err = %v, want ErrUnavailable", err)
	}
}
