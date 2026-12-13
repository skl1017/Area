package serviceauth

import (
	"context"
	"errors"
	"net/http"
	"net/url"

	"golang.org/x/oauth2"
	"golang.org/x/oauth2/clientcredentials"
)

// ClientConfig describes the token one service needs to call another one.
// A token is only valid for its Audience: use one config per target service.
type ClientConfig struct {
	// TokenURL is auth-service's token endpoint, reached on the Docker network:
	// http://auth:8080/internal/oauth/token.
	TokenURL     string
	ClientID     string
	ClientSecret string
	// Audience is the target service, e.g. "connector-service".
	Audience string
	Scopes   []string
}

func (c ClientConfig) validate() error {
	if c.TokenURL == "" || c.ClientID == "" || c.ClientSecret == "" || c.Audience == "" || len(c.Scopes) == 0 {
		return errors.New("serviceauth: TokenURL, ClientID, ClientSecret, Audience and Scopes are required")
	}
	return nil
}

func (c ClientConfig) oauth2() clientcredentials.Config {
	return clientcredentials.Config{
		ClientID:       c.ClientID,
		ClientSecret:   c.ClientSecret,
		TokenURL:       c.TokenURL,
		Scopes:         c.Scopes,
		EndpointParams: url.Values{"audience": {c.Audience}},
		AuthStyle:      oauth2.AuthStyleInHeader,
	}
}

// TokenSource returns the cached service tokens of cfg: a new one is requested
// only when the current one is about to expire.
func TokenSource(ctx context.Context, cfg ClientConfig) (oauth2.TokenSource, error) {
	if err := cfg.validate(); err != nil {
		return nil, err
	}
	conf := cfg.oauth2()
	return conf.TokenSource(ctx), nil
}

// NewClient returns an HTTP client that adds "Authorization: Bearer <service
// token>" to every request. ctx is used to request tokens, not to send the
// requests themselves; an *http.Client set on it with oauth2.HTTPClient is used
// to reach auth-service.
func NewClient(ctx context.Context, cfg ClientConfig) (*http.Client, error) {
	if err := cfg.validate(); err != nil {
		return nil, err
	}
	conf := cfg.oauth2()
	return conf.Client(ctx), nil
}
