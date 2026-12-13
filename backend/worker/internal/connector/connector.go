// Package connector calls the /internal/* routes of connector-service with a
// service token of the Worker.
package connector

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"golang.org/x/oauth2"

	"github.com/rayan-ouer/Area/backend/serviceauth"
	"github.com/rayan-ouer/Area/backend/worker/internal/config"
)

const (
	audience = "connector-service"
	scope    = "credentials:read"
	timeout  = 10 * time.Second
)

var (
	// ErrNotFound: the connection does not exist or is not the user's.
	ErrNotFound = errors.New("connector: connection not found")
	// ErrReauthRequired: the user must authorize the connection again
	// (paused_auth, revoked grant). Retrying does not help.
	ErrReauthRequired = errors.New("connector: connection must be authorized again")
)

// AccessToken is a provider access token, valid for at least 30 seconds.
type AccessToken struct {
	AccessToken string `json:"accessToken"`
	TokenType   string `json:"tokenType"`
}

type Client struct {
	baseURL string
	http    *http.Client
}

// New returns a client that gets, caches and renews its service token itself.
func New(cfg *config.ServiceClient) (*Client, error) {
	// Used to reach auth-service when a token is requested.
	ctx := context.WithValue(context.Background(), oauth2.HTTPClient, &http.Client{Timeout: timeout})
	httpClient, err := serviceauth.NewClient(ctx, serviceauth.ClientConfig{
		TokenURL:     cfg.TokenURL,
		ClientID:     "worker",
		ClientSecret: cfg.ClientSecret,
		Audience:     audience,
		Scopes:       []string{scope},
	})
	if err != nil {
		return nil, err
	}
	httpClient.Timeout = timeout
	return &Client{baseURL: strings.TrimRight(cfg.ConnectorURL, "/"), http: httpClient}, nil
}

// AccessToken returns a fresh provider token of the connection, which must
// belong to userID. Errors other than ErrNotFound and ErrReauthRequired are
// transient (network, auth-service or provider unavailable).
func (c *Client) AccessToken(ctx context.Context, connectionID, userID string) (AccessToken, error) {
	body, err := json.Marshal(map[string]string{"userId": userID})
	if err != nil {
		return AccessToken{}, err
	}
	endpoint := c.baseURL + "/internal/connections/" + url.PathEscape(connectionID) + "/access-token"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return AccessToken{}, err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.http.Do(req)
	if err != nil {
		return AccessToken{}, fmt.Errorf("connector: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	if err != nil {
		return AccessToken{}, fmt.Errorf("connector: %w", err)
	}

	switch resp.StatusCode {
	case http.StatusOK:
		var token AccessToken
		if err := json.Unmarshal(raw, &token); err != nil || token.AccessToken == "" {
			return AccessToken{}, errors.New("connector: invalid access token response")
		}
		return token, nil
	case http.StatusNotFound:
		return AccessToken{}, ErrNotFound
	case http.StatusConflict:
		return AccessToken{}, ErrReauthRequired
	default:
		var problem struct {
			Code string `json:"code"`
		}
		_ = json.Unmarshal(raw, &problem)
		return AccessToken{}, fmt.Errorf("connector: status %d %s", resp.StatusCode, problem.Code)
	}
}
