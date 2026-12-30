package authretry

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

type fakeCredentials struct {
	renewErr error
	rejected []string
}

func (f *fakeCredentials) AccessToken(context.Context) (string, error) { return "old", nil }

func (f *fakeCredentials) Renew(_ context.Context, rejected string) (string, error) {
	f.rejected = append(f.rejected, rejected)
	return "new", f.renewErr
}

// post sends a request through a bound context to a provider that only accepts
// the token "new", and returns the final status and the
// bodies the provider received.
func post(t *testing.T, creds *fakeCredentials, authorization string) (int, []string, error) {
	t.Helper()
	var bodies []string
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		bodies = append(bodies, string(body))
		if r.Header.Get("Authorization") != "Bearer new" {
			w.WriteHeader(http.StatusUnauthorized)
		}
	}))
	t.Cleanup(provider.Close)

	nc := sharednode.NodeContext{HTTP: provider.Client()}
	Bind(&nc, creds)
	if _, err := nc.Credentials.AccessToken(context.Background()); err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, provider.URL, strings.NewReader("payload"))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", authorization)
	resp, err := nc.HTTP.Do(req)
	if err != nil {
		return 0, bodies, err
	}
	_ = resp.Body.Close()
	return resp.StatusCode, bodies, nil
}

func TestRefusedTokenIsRenewedAndRequestRepeated(t *testing.T) {
	creds := &fakeCredentials{}
	status, bodies, err := post(t, creds, "Bearer old")
	if err != nil || status != http.StatusOK {
		t.Fatalf("status = %d, err = %v", status, err)
	}
	if len(creds.rejected) != 1 || creds.rejected[0] != "old" {
		t.Errorf("rejected = %v, want [old]", creds.rejected)
	}
	if len(bodies) != 2 || bodies[1] != "payload" {
		t.Errorf("bodies = %q, want the payload twice", bodies)
	}
}

func TestRevokedConnectionKeepsThe401(t *testing.T) {
	creds := &fakeCredentials{renewErr: sharednode.NewError("AUTH_REVOKED", "revoked", false)}
	status, bodies, err := post(t, creds, "Bearer old")
	if err != nil || status != http.StatusUnauthorized || len(bodies) != 1 {
		t.Fatalf("status = %d, err = %v, %d requests", status, err, len(bodies))
	}
}

func TestConnectorFailureIsRetryable(t *testing.T) {
	_, _, err := post(t, &fakeCredentials{renewErr: errors.New("connector down")}, "Bearer old")
	if err == nil || !sharednode.IsRetryable(err) {
		t.Fatalf("err = %v, want a retryable error", err)
	}
}

func TestOtherAuthorizationIsLeftAlone(t *testing.T) {
	creds := &fakeCredentials{}
	status, _, err := post(t, creds, "Bearer someone-else")
	if err != nil || status != http.StatusUnauthorized || len(creds.rejected) != 0 {
		t.Fatalf("status = %d, err = %v, rejected = %v", status, err, creds.rejected)
	}
}
