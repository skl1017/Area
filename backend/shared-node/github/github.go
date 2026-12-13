// Package github implements GitHub triggers and reactions for AREA.
package github

import (
	"context"
	"errors"
	"net/http"
	"strings"

	gogithub "github.com/google/go-github/v93/github"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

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
