// Package config reads the Worker settings from the environment, once.
package config

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
)

type Config struct {
	Port    string
	AMQPURL string
	// Prefetch is the number of jobs a Worker runs at once (WORKER_PREFETCH).
	Prefetch int
	// Service is empty when SERVICE_CLIENT_SECRET is not set: the Worker then
	// cannot call the /internal/* routes of the other services.
	Service *ServiceClient
}

// ServiceClient is what the Worker needs to call another service in its own
// name (client_credentials): auth-service's token endpoint and its secret.
type ServiceClient struct {
	TokenURL     string
	ClientSecret string
	ConnectorURL string
	WorkflowURL  string
}

func Load() (Config, error) {
	cfg := Config{Port: os.Getenv("PORT"), AMQPURL: os.Getenv("AMQP_URL")}
	if cfg.Port == "" {
		cfg.Port = "8080"
	}
	if cfg.AMQPURL == "" {
		return Config{}, errors.New("missing required environment variable AMQP_URL")
	}
	cfg.Prefetch = 10
	if raw := os.Getenv("WORKER_PREFETCH"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 1000 {
			return Config{}, fmt.Errorf("WORKER_PREFETCH must be an integer between 1 and 1000, got %q", raw)
		}
		cfg.Prefetch = n
	}

	secret := os.Getenv("SERVICE_CLIENT_SECRET")
	if secret == "" {
		return cfg, nil
	}
	svc := &ServiceClient{
		TokenURL:     os.Getenv("AUTH_TOKEN_URL"),
		ClientSecret: secret,
		ConnectorURL: os.Getenv("CONNECTOR_URL"),
		WorkflowURL:  os.Getenv("WORKFLOW_URL"),
	}
	for name, value := range map[string]string{
		"AUTH_TOKEN_URL": svc.TokenURL, "CONNECTOR_URL": svc.ConnectorURL, "WORKFLOW_URL": svc.WorkflowURL,
	} {
		if u, err := url.Parse(value); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return Config{}, fmt.Errorf("%s must be an http(s) URL when SERVICE_CLIENT_SECRET is set", name)
		}
	}
	cfg.Service = svc
	return cfg, nil
}
