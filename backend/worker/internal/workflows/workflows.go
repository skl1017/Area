// Package workflows loads workflow versions from the /internal/* routes of
// workflow-service with a service token of the Worker.
package workflows

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/oauth2"

	"github.com/rayan-ouer/Area/backend/serviceauth"
	"github.com/rayan-ouer/Area/backend/worker/internal/config"
	"github.com/rayan-ouer/Area/backend/worker/internal/engine"
)

const (
	audience  = "workflow-service"
	scope     = "workflows:read"
	timeout   = 10 * time.Second
	cacheSize = 256
)

// ErrNotFound: the version does not exist or is not the user's. Retrying does
// not help.
var ErrNotFound = errors.New("workflows: version not found")

type Client struct {
	baseURL string
	http    *http.Client

	// A version is immutable: cached entries never expire, the oldest is
	// evicted first.
	mu    sync.Mutex
	cache map[string]engine.Definition
	keys  []string
}

func New(cfg *config.ServiceClient) (*Client, error) {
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
	return &Client{
		baseURL: strings.TrimRight(cfg.WorkflowURL, "/"),
		http:    httpClient,
		cache:   map[string]engine.Definition{},
	}, nil
}

// Version returns the definition of a version of a workflow of userID.
// Errors other than ErrNotFound are transient.
func (c *Client) Version(ctx context.Context, workflowID string, version int, userID string) (engine.Definition, error) {
	key := workflowID + ":" + strconv.Itoa(version) + ":" + userID
	c.mu.Lock()
	def, ok := c.cache[key]
	c.mu.Unlock()
	if ok {
		return def, nil
	}

	def, err := c.fetch(ctx, workflowID, version, userID)
	if err != nil {
		return engine.Definition{}, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, ok := c.cache[key]; !ok {
		if len(c.keys) == cacheSize {
			delete(c.cache, c.keys[0])
			c.keys = c.keys[1:]
		}
		c.cache[key] = def
		c.keys = append(c.keys, key)
	}
	return def, nil
}

func (c *Client) fetch(ctx context.Context, workflowID string, version int, userID string) (engine.Definition, error) {
	endpoint := c.baseURL + "/internal/workflows/" + url.PathEscape(workflowID) +
		"/versions/" + strconv.Itoa(version) + "?" + url.Values{"userId": {userID}}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return engine.Definition{}, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return engine.Definition{}, fmt.Errorf("workflows: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return engine.Definition{}, fmt.Errorf("workflows: %w", err)
	}

	switch resp.StatusCode {
	case http.StatusOK:
		var def engine.Definition
		d := json.NewDecoder(bytes.NewReader(raw))
		d.UseNumber()
		if err := d.Decode(&def); err != nil || def.Trigger.Type == "" {
			return engine.Definition{}, errors.New("workflows: invalid version response")
		}
		return def, nil
	case http.StatusNotFound:
		return engine.Definition{}, ErrNotFound
	default:
		var problem struct {
			Code string `json:"code"`
		}
		_ = json.Unmarshal(raw, &problem)
		return engine.Definition{}, fmt.Errorf("workflows: status %d %s", resp.StatusCode, problem.Code)
	}
}

// Unavailable stands for the client when the Worker has no service token.
type Unavailable struct{}

func (Unavailable) Version(context.Context, string, int, string) (engine.Definition, error) {
	return engine.Definition{}, errors.New("workflows: no service token, set SERVICE_CLIENT_SECRET")
}
