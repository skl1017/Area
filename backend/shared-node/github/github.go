// Package github implements GitHub triggers and reactions for AREA.
package github

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	gogithub "github.com/google/go-github/v93/github"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

type pollCursor struct {
	ETag string `json:"etag"`
	Last int    `json:"last"`
}

func parsePollCursor(cursor string) (pollCursor, error) {
	if cursor == "" {
		return pollCursor{}, nil
	}
	var cur pollCursor
	if err := json.Unmarshal([]byte(cursor), &cur); err != nil {
		return pollCursor{}, sharednode.NewError(sharednode.CodeInvalidInput, "invalid poll cursor", false)
	}
	return cur, nil
}

func encodePollCursor(cur pollCursor) (string, error) {
	b, err := json.Marshal(cur)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

// Service is the GitHub OAuth2 integration in the catalog.
var Service = sharednode.Service{ID: "github", Auth: sharednode.AuthOAuth2}

func githubRequires() *sharednode.Requires {
	return &sharednode.Requires{Connection: "github", Scopes: []string{"repo"}}
}

type doer struct {
	c sharednode.HTTPClient
}

func (d doer) RoundTrip(req *http.Request) (*http.Response, error) {
	if d.c == nil {
		return nil, errors.New("github: no HTTP client")
	}
	return d.c.Do(req)
}

func newClient(ctx context.Context, nc sharednode.NodeContext) (*gogithub.Client, error) {
	if nc.Credentials == nil {
		return nil, sharednode.NewError("CONNECTION_REQUIRED", "missing GitHub connection", false)
	}
	token, err := nc.Credentials.AccessToken(ctx)
	if err != nil {
		return nil, err
	}
	httpClient := &http.Client{Transport: doer{c: nc.HTTP}}
	return gogithub.NewClient(
		gogithub.WithHTTPClient(httpClient),
		gogithub.WithAuthToken(token),
	)
}

// RepoPattern is the catalog pattern for a GitHub repository input: owner/name,
// with no extra slash. Keep it aligned with parseRepo.
const RepoPattern = `^[^/]+/[^/]+$`

func parseRepo(repo string) (owner, name string, err error) {
	before, after, ok := strings.Cut(strings.TrimSpace(repo), "/")
	if !ok || before == "" || after == "" || strings.Contains(after, "/") {
		return "", "", sharednode.NewError(sharednode.CodeInvalidInput, "repo must be owner/name", false)
	}
	return before, after, nil
}

func toNodeError(err error) error {
	var rateErr *gogithub.RateLimitError
	if errors.As(err, &rateErr) {
		return sharednode.NewError("RATE_LIMITED", "GitHub rate limit exceeded", true)
	}
	var abuseErr *gogithub.AbuseRateLimitError
	if errors.As(err, &abuseErr) {
		return sharednode.NewError("RATE_LIMITED", "GitHub abuse rate limit", true)
	}
	var ghErr *gogithub.ErrorResponse
	if errors.As(err, &ghErr) && ghErr.Response != nil {
		switch ghErr.Response.StatusCode {
		case http.StatusUnauthorized:
			return sharednode.NewError("AUTH_REQUIRED", "GitHub authentication failed", false)
		case http.StatusForbidden:
			return sharednode.NewError("FORBIDDEN", "GitHub access denied", false)
		case http.StatusNotFound:
			return sharednode.NewError("NOT_FOUND", "GitHub resource not found", false)
		case http.StatusUnprocessableEntity:
			return sharednode.NewError(sharednode.CodeInvalidInput, "GitHub rejected the request", false)
		}
	}
	return err
}
