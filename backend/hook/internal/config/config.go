// Package config loads hook-service environment settings.
package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"

	"github.com/rayan-ouer/Area/backend/hook/internal/secret"
)

// Config holds runtime settings for hook-service.
type Config struct {
	DatabaseURL         string
	AMQPURL             string
	Port                string
	DefaultPollInterval int
	WebhookSecrets      *secret.Cipher
	JWKSURL             string
	JWTIssuer           string
	JWTAudience         string
	GatewayOrigin       string
}

// Load reads configuration from the environment.
func Load() (Config, error) {
	dbURL, err := requireEnv("DATABASE_URL")
	if err != nil {
		return Config{}, err
	}
	amqpURL, err := requireEnv("AMQP_URL")
	if err != nil {
		return Config{}, err
	}
	jwksURL, err := requireEnv("JWKS_URL")
	if err != nil {
		return Config{}, err
	}
	jwtIssuer, err := requireEnv("JWT_ISSUER")
	if err != nil {
		return Config{}, err
	}
	jwtAudience, err := requireEnv("JWT_AUDIENCE")
	if err != nil {
		return Config{}, err
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	encRaw, err := requireEnv("HOOK_ENCRYPTION_KEY")
	if err != nil {
		return Config{}, err
	}
	encKey, err := secret.ParseKey(encRaw)
	if err != nil {
		return Config{}, fmt.Errorf("invalid HOOK_ENCRYPTION_KEY: %w", err)
	}
	webhookSecrets, err := secret.NewCipher(encKey)
	if err != nil {
		return Config{}, fmt.Errorf("HOOK_ENCRYPTION_KEY: %w", err)
	}

	defaultPoll := 60
	if v := os.Getenv("HOOK_DEFAULT_POLL_INTERVAL_SEC"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n <= 0 {
			return Config{}, fmt.Errorf("invalid HOOK_DEFAULT_POLL_INTERVAL_SEC: %q", v)
		}
		defaultPoll = n
	}
	gatewayOrigin := os.Getenv("GATEWAY_PUBLIC_URL")
	if gatewayOrigin == "" {
		gatewayOrigin = jwtIssuer
	}
	return Config{
		DatabaseURL:         dbURL,
		AMQPURL:             amqpURL,
		Port:                port,
		DefaultPollInterval: defaultPoll,
		WebhookSecrets:      webhookSecrets,
		JWKSURL:             jwksURL,
		JWTIssuer:           jwtIssuer,
		JWTAudience:         jwtAudience,
		GatewayOrigin:       strings.TrimRight(gatewayOrigin, "/"),
	}, nil
}

func requireEnv(key string) (string, error) {
	v := os.Getenv(key)
	if v == "" {
		return "", fmt.Errorf("missing required environment variable %s", key)
	}
	return v, nil
}
