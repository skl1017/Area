package config

import "testing"

func TestLoad(t *testing.T) {
	t.Setenv("AMQP_URL", "amqp://area:area@rabbitmq:5672/")
	t.Setenv("PORT", "")
	t.Setenv("SERVICE_CLIENT_SECRET", "")

	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != "8080" || cfg.Service != nil {
		t.Fatalf("cfg = %+v, want port 8080 and no service client", cfg)
	}

	t.Setenv("SERVICE_CLIENT_SECRET", "s3cret")
	t.Setenv("AUTH_TOKEN_URL", "http://auth:8080/internal/oauth/token")
	t.Setenv("CONNECTOR_URL", "http://connector:8080")
	cfg, err = Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Service == nil || cfg.Service.ClientSecret != "s3cret" || cfg.Service.ConnectorURL != "http://connector:8080" {
		t.Fatalf("service = %+v", cfg.Service)
	}

	t.Setenv("CONNECTOR_URL", "")
	if _, err := Load(); err == nil {
		t.Fatal("secret without CONNECTOR_URL accepted")
	}

	t.Setenv("AMQP_URL", "")
	if _, err := Load(); err == nil {
		t.Fatal("missing AMQP_URL accepted")
	}
}
