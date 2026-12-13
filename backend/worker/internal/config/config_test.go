package config

import "testing"

func TestLoad(t *testing.T) {
	t.Setenv("AMQP_URL", "amqp://area:area@rabbitmq:5672/")
	t.Setenv("PORT", "")
	t.Setenv("SERVICE_CLIENT_SECRET", "")
	t.Setenv("WORKER_PREFETCH", "")

	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != "8080" || cfg.Prefetch != 10 || cfg.Service != nil {
		t.Fatalf("cfg = %+v, want port 8080, prefetch 10 and no service client", cfg)
	}

	t.Setenv("WORKER_PREFETCH", "3")
	if cfg, err = Load(); err != nil || cfg.Prefetch != 3 {
		t.Fatalf("prefetch = %d, err = %v", cfg.Prefetch, err)
	}
	for _, bad := range []string{"0", "-1", "ten", "1001"} {
		t.Setenv("WORKER_PREFETCH", bad)
		if _, err := Load(); err == nil {
			t.Fatalf("WORKER_PREFETCH=%s accepted", bad)
		}
	}
	t.Setenv("WORKER_PREFETCH", "")

	t.Setenv("SERVICE_CLIENT_SECRET", "s3cret")
	t.Setenv("AUTH_TOKEN_URL", "http://auth:8080/internal/oauth/token")
	t.Setenv("CONNECTOR_URL", "http://connector:8080")
	t.Setenv("WORKFLOW_URL", "http://workflow:8080")
	cfg, err = Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Service == nil || cfg.Service.ClientSecret != "s3cret" || cfg.Service.ConnectorURL != "http://connector:8080" ||
		cfg.Service.WorkflowURL != "http://workflow:8080" {
		t.Fatalf("service = %+v", cfg.Service)
	}

	t.Setenv("WORKFLOW_URL", "")
	if _, err := Load(); err == nil {
		t.Fatal("secret without WORKFLOW_URL accepted")
	}
	t.Setenv("WORKFLOW_URL", "http://workflow:8080")

	t.Setenv("CONNECTOR_URL", "")
	if _, err := Load(); err == nil {
		t.Fatal("secret without CONNECTOR_URL accepted")
	}

	t.Setenv("AMQP_URL", "")
	if _, err := Load(); err == nil {
		t.Fatal("missing AMQP_URL accepted")
	}
}
