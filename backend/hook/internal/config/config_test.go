package config

import (
	"os"
	"testing"
)

func TestLoad_hookEncryptionKey(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://u:p@localhost/db")
	t.Setenv("AMQP_URL", "amqp://area:area@localhost:5672/")
	t.Setenv("JWKS_URL", "http://auth:8080/.well-known/jwks.json")
	t.Setenv("JWT_ISSUER", "http://localhost")
	t.Setenv("JWT_AUDIENCE", "area-api")

	unset := func(key string) {
		t.Setenv(key, "")
		_ = os.Unsetenv(key)
	}
	unset("HOOK_ENCRYPTION_KEY")
	if _, err := Load(); err == nil {
		t.Fatal("missing HOOK_ENCRYPTION_KEY accepted")
	}

	t.Setenv("HOOK_ENCRYPTION_KEY", "not-valid-base64!!!")
	if _, err := Load(); err == nil {
		t.Fatal("invalid HOOK_ENCRYPTION_KEY accepted")
	}

	t.Setenv("HOOK_ENCRYPTION_KEY", "AQID")
	if _, err := Load(); err == nil {
		t.Fatal("short HOOK_ENCRYPTION_KEY accepted")
	}

	t.Setenv("HOOK_ENCRYPTION_KEY", "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=")
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.WebhookSecrets == nil {
		t.Fatal("WebhookSecrets is nil")
	}
}
