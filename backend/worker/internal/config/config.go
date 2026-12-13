// Package config reads the Worker settings from the environment, once.
package config

import (
	"errors"
	"fmt"
	"net/url"
	"os"
)

type Config struct {
	Port    string
	AMQPURL string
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
}

func Load() (Config, error) {
	cfg := Config{Port: os.Getenv("PORT"), AMQPURL: os.Getenv("AMQP_URL")}
	if cfg.Port == "" {
		cfg.Port = "8080"
	}
	if cfg.AMQPURL == "" {
		return Config{}, errors.New("missing required environment variable AMQP_URL")
	}

	secret := os.Getenv("SERVICE_CLIENT_SECRET")
	if secret == "" {
		return cfg, nil
	}
	svc := &ServiceClient{
		TokenURL:     os.Getenv("AUTH_TOKEN_URL"),
		ClientSecret: secret,
		ConnectorURL: os.Getenv("CONNECTOR_URL"),
	}
	for name, value := range map[string]string{"AUTH_TOKEN_URL": svc.TokenURL, "CONNECTOR_URL": svc.ConnectorURL} {
		if u, err := url.Parse(value); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return Config{}, fmt.Errorf("%s must be an http(s) URL when SERVICE_CLIENT_SECRET is set", name)
		}
	}
	cfg.Service = svc
	return cfg, nil
}
