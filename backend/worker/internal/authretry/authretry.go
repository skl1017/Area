// Package authretry replaces a provider token that was refused with a 401, for
// example because the user revoked it, whatever node made the request.
package authretry

import (
	"context"
	"io"
	"net/http"
	"strings"
	"sync"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

// Renewer is implemented by credentials that can replace a refused token.
type Renewer interface {
	// Renew reports rejected to connector-service and returns another token. A
	// non-retryable error means that the user must authorize again.
	Renew(ctx context.Context, rejected string) (string, error)
}

// Bind sets the credentials of nc. If they implement Renewer, a request that
// carries their token and gets a 401 is sent once more with a renewed token.
// The provider did not execute the refused request, so repeating it is safe.
func Bind(nc *sharednode.NodeContext, creds sharednode.Credentials) {
	nc.Credentials = creds
	renewer, ok := creds.(Renewer)
	if !ok || nc.HTTP == nil {
		return
	}
	s := &session{creds: creds, renewer: renewer, http: nc.HTTP, issued: map[string]bool{}}
	nc.Credentials, nc.HTTP = s, s
}

type session struct {
	creds   sharednode.Credentials
	renewer Renewer
	http    sharednode.HTTPClient

	mu sync.Mutex
	// issued holds the tokens given to the node: a 401 on any other
	// authorization says nothing about the connection.
	issued map[string]bool
}

func (s *session) AccessToken(ctx context.Context) (string, error) {
	token, err := s.creds.AccessToken(ctx)
	if err == nil {
		s.remember(token)
	}
	return token, err
}

func (s *session) Do(req *http.Request) (*http.Response, error) {
	resp, err := s.http.Do(req)
	if err != nil || resp.StatusCode != http.StatusUnauthorized {
		return resp, err
	}
	scheme, rejected, _ := strings.Cut(req.Header.Get("Authorization"), " ")
	if !s.wasIssued(rejected) {
		return resp, nil
	}
	token, err := s.renewer.Renew(req.Context(), rejected)
	if err != nil {
		if !sharednode.IsRetryable(err) {
			return resp, nil // The node reports the 401 itself.
		}
		_ = resp.Body.Close()
		return nil, err
	}
	s.remember(token)

	retry := req.Clone(req.Context())
	if req.Body != nil && req.Body != http.NoBody {
		if req.GetBody == nil {
			return resp, nil
		}
		if retry.Body, err = req.GetBody(); err != nil {
			return resp, nil
		}
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
	_ = resp.Body.Close()
	retry.Header.Set("Authorization", scheme+" "+token)
	return s.http.Do(retry)
}

func (s *session) remember(token string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.issued[token] = true
}

func (s *session) wasIssued(token string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return token != "" && s.issued[token]
}
