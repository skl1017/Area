package serviceauth

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	jwksCacheTTL = 5 * time.Minute
	// Minimum delay between two JWKS downloads triggered by an unknown kid, so
	// forged tokens cannot make a service flood auth-service.
	jwksRefetchCooldown = 30 * time.Second
	jwksMaxBytes        = 1 << 20
)

var (
	// ErrInvalidToken: missing, malformed, badly signed, expired token, or
	// wrong issuer / audience. Answer 401.
	ErrInvalidToken = errors.New("serviceauth: invalid token")
	// ErrForbidden: valid token, but another caller or a missing scope. Answer 403.
	ErrForbidden = errors.New("serviceauth: forbidden")
	// ErrUnavailable: the JWKS could not be downloaded. Answer 503.
	ErrUnavailable = errors.New("serviceauth: JWKS unavailable")
)

type VerifierConfig struct {
	// JWKSURL is auth-service's key set: http://auth:8080/.well-known/jwks.json.
	JWKSURL string
	// Issuer is the exact iss claim auth-service signs (its PUBLIC_ORIGIN).
	Issuer string
	// Audience is this service's name, e.g. "hook-service".
	Audience string
	// HTTPClient downloads the JWKS. Default: a client with a 5 s timeout.
	HTTPClient *http.Client
}

// Verifier checks the JWTs of auth-service. Safe for concurrent use.
type Verifier struct {
	cfg VerifierConfig
	now func() time.Time

	mu        sync.RWMutex
	keys      map[string]ed25519.PublicKey
	expiresAt time.Time

	// Held during a download: one at a time.
	fetchMu   sync.Mutex
	lastFetch time.Time
}

func NewVerifier(cfg VerifierConfig) (*Verifier, error) {
	if cfg.JWKSURL == "" || cfg.Issuer == "" || cfg.Audience == "" {
		return nil, errors.New("serviceauth: JWKSURL, Issuer and Audience are required")
	}
	if cfg.HTTPClient == nil {
		cfg.HTTPClient = &http.Client{Timeout: 5 * time.Second}
	}
	return &Verifier{cfg: cfg, now: time.Now}, nil
}

// Claims of a verified token.
type Claims struct {
	// Subject is "svc:<client id>" for a service token, the user id otherwise.
	Subject   string
	Scopes    []string
	ExpiresAt time.Time
}

func (c Claims) HasScope(scope string) bool {
	return slices.Contains(c.Scopes, scope)
}

// Authorize checks that the token comes from the service client (e.g.
// "worker") and carries scope. It returns ErrForbidden otherwise.
func (c Claims) Authorize(client, scope string) error {
	if c.Subject != "svc:"+client || !c.HasScope(scope) {
		return ErrForbidden
	}
	return nil
}

// Verify checks the value of an Authorization header ("Bearer <jwt>").
func (v *Verifier) Verify(ctx context.Context, authorization string) (Claims, error) {
	scheme, token, ok := strings.Cut(authorization, " ")
	if !ok || !strings.EqualFold(scheme, "bearer") || token == "" {
		return Claims{}, ErrInvalidToken
	}
	return v.VerifyToken(ctx, token)
}

type jwtHeader struct {
	Alg string `json:"alg"`
	Kid string `json:"kid"`
}

type jwtClaims struct {
	Sub   string   `json:"sub"`
	Iss   string   `json:"iss"`
	Aud   audience `json:"aud"`
	Exp   *int64   `json:"exp"`
	Nbf   *int64   `json:"nbf"`
	Scope string   `json:"scope"`
}

// audience is the aud claim: one string or an array of strings.
type audience []string

func (a *audience) UnmarshalJSON(data []byte) error {
	var one string
	if err := json.Unmarshal(data, &one); err == nil {
		*a = audience{one}
		return nil
	}
	var many []string
	if err := json.Unmarshal(data, &many); err != nil {
		return err
	}
	*a = many
	return nil
}

// VerifyToken checks a compact JWT.
func (v *Verifier) VerifyToken(ctx context.Context, token string) (Claims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return Claims{}, ErrInvalidToken
	}
	var header jwtHeader
	if err := decodeSegment(parts[0], &header); err != nil || header.Alg != "EdDSA" || header.Kid == "" {
		return Claims{}, ErrInvalidToken
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return Claims{}, ErrInvalidToken
	}
	key, err := v.key(ctx, header.Kid)
	if err != nil {
		return Claims{}, err
	}
	if !ed25519.Verify(key, []byte(parts[0]+"."+parts[1]), signature) {
		return Claims{}, ErrInvalidToken
	}

	var claims jwtClaims
	if err := decodeSegment(parts[1], &claims); err != nil {
		return Claims{}, ErrInvalidToken
	}
	now := v.now().Unix()
	if claims.Sub == "" || claims.Iss != v.cfg.Issuer || !slices.Contains(claims.Aud, v.cfg.Audience) ||
		claims.Exp == nil || *claims.Exp <= now || (claims.Nbf != nil && *claims.Nbf > now) {
		return Claims{}, ErrInvalidToken
	}
	return Claims{
		Subject:   claims.Sub,
		Scopes:    strings.Fields(claims.Scope),
		ExpiresAt: time.Unix(*claims.Exp, 0),
	}, nil
}

func decodeSegment(segment string, dst any) error {
	raw, err := base64.RawURLEncoding.DecodeString(segment)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, dst)
}

// key returns the public key kid, downloading the JWKS when the cache is
// expired or does not know kid (key rotation).
func (v *Verifier) key(ctx context.Context, kid string) (ed25519.PublicKey, error) {
	if key, _ := v.cached(kid); key != nil {
		return key, nil
	}

	v.fetchMu.Lock()
	defer v.fetchMu.Unlock()
	// Whoever waited for the lock re-checks the cache first.
	key, fresh := v.cached(kid)
	if key != nil {
		return key, nil
	}
	if fresh && v.now().Sub(v.lastFetch) < jwksRefetchCooldown {
		return nil, ErrInvalidToken
	}
	v.lastFetch = v.now()

	keys, err := v.fetch(ctx)
	if err != nil {
		return nil, err
	}
	v.mu.Lock()
	v.keys, v.expiresAt = keys, v.now().Add(jwksCacheTTL)
	v.mu.Unlock()
	if key = keys[kid]; key == nil {
		return nil, ErrInvalidToken
	}
	return key, nil
}

// cached returns the key kid if the cache is fresh, and whether it is fresh.
func (v *Verifier) cached(kid string) (ed25519.PublicKey, bool) {
	v.mu.RLock()
	defer v.mu.RUnlock()
	if !v.now().Before(v.expiresAt) {
		return nil, false
	}
	return v.keys[kid], true
}

type jwk struct {
	Kty string `json:"kty"`
	Crv string `json:"crv"`
	Kid string `json:"kid"`
	X   string `json:"x"`
	Alg string `json:"alg"`
	Use string `json:"use"`
}

func (v *Verifier) fetch(ctx context.Context) (map[string]ed25519.PublicKey, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.cfg.JWKSURL, nil)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnavailable, err)
	}
	resp, err := v.cfg.HTTPClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnavailable, err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w: status %d", ErrUnavailable, resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, jwksMaxBytes))
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnavailable, err)
	}
	var set struct {
		Keys []jwk `json:"keys"`
	}
	if err := json.Unmarshal(body, &set); err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnavailable, err)
	}

	keys := make(map[string]ed25519.PublicKey, len(set.Keys))
	for _, k := range set.Keys {
		if k.Kty != "OKP" || k.Crv != "Ed25519" || k.Kid == "" ||
			(k.Alg != "" && k.Alg != "EdDSA") || (k.Use != "" && k.Use != "sig") {
			continue
		}
		x, err := base64.RawURLEncoding.DecodeString(k.X)
		if err != nil || len(x) != ed25519.PublicKeySize {
			continue
		}
		keys[k.Kid] = ed25519.PublicKey(x)
	}
	return keys, nil
}
