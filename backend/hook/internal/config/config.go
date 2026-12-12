// Package config loads hook-service environment settings.
package config

import (
	"fmt"
	"os"
	"strconv"
)

// Config holds runtime settings for hook-service.
type Config struct {
	DatabaseURL         string
	AMQPURL             string
	Port                string
	DefaultPollInterval int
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
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	defaultPoll := 60
	if v := os.Getenv("HOOK_DEFAULT_POLL_INTERVAL_SEC"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n <= 0 {
			return Config{}, fmt.Errorf("invalid HOOK_DEFAULT_POLL_INTERVAL_SEC: %q", v)
		}
		defaultPoll = n
	}
	return Config{
		DatabaseURL:         dbURL,
		AMQPURL:             amqpURL,
		Port:                port,
		DefaultPollInterval: defaultPoll,
	}, nil
}

func requireEnv(key string) (string, error) {
	v := os.Getenv(key)
	if v == "" {
		return "", fmt.Errorf("missing required environment variable %s", key)
	}
	return v, nil
}
