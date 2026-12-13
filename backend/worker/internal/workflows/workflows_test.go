package workflows

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/rayan-ouer/Area/backend/worker/internal/config"
)

const (
	workflowID = "0193a000-0000-7000-8000-000000000001"
	userID     = "0193a000-0000-7000-8000-000000000002"
	secret     = "dev-worker-secret" //nolint:gosec // dev secret of the fake auth-service
)

const version = `{"workflowId":"` + workflowID + `","version":3,"userId":"` + userID + `",
"trigger":{"type":"github.issue_opened","connectionId":"c1","config":{"repo":"acme/api"}},
"nodes":[{"id":"node_1","type":"discord.send_message","config":{"content":"{{ trigger.title }}","channelId":1311864720347271208}}],
"edges":[{"from":"trigger","to":"node_1"}]}`

type stack struct {
	cfg    *config.ServiceClient
	calls  atomic.Int32
	status int
}

func newStack(t *testing.T) *stack {
	t.Helper()
	s := &stack{status: http.StatusOK}
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, pw, _ := r.BasicAuth()
		w.Header().Set("Content-Type", "application/json")
		if id != "worker" || pw != secret || r.PostFormValue("audience") != "workflow-service" ||
			r.PostFormValue("scope") != "workflows:read" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"invalid_client"}`))
			return
		}
		_, _ = w.Write([]byte(`{"access_token":"svc-jwt","token_type":"Bearer","expires_in":300}`))
	}))
	t.Cleanup(auth.Close)

	wf := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.calls.Add(1)
		switch {
		case r.Header.Get("Authorization") != "Bearer svc-jwt":
			w.WriteHeader(http.StatusUnauthorized)
		case r.URL.Path != "/internal/workflows/"+workflowID+"/versions/3" || r.URL.Query().Get("userId") != userID:
			w.WriteHeader(http.StatusNotFound)
		case s.status != http.StatusOK:
			w.Header().Set("Content-Type", "application/problem+json")
			w.WriteHeader(s.status)
			_, _ = w.Write([]byte(`{"code":"SOME_CODE"}`))
		default:
			_, _ = w.Write([]byte(version))
		}
	}))
	t.Cleanup(wf.Close)

	s.cfg = &config.ServiceClient{TokenURL: auth.URL, ClientSecret: secret, WorkflowURL: wf.URL + "/"}
	return s
}

func TestVersionIsCached(t *testing.T) {
	s := newStack(t)
	client, err := New(s.cfg)
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		def, err := client.Version(context.Background(), workflowID, 3, userID)
		if err != nil {
			t.Fatal(err)
		}
		if def.Trigger.Type != "github.issue_opened" || def.Trigger.ConnectionID != "c1" ||
			len(def.Nodes) != 1 || def.Nodes[0].Config["content"] != "{{ trigger.title }}" ||
			def.Nodes[0].Config["channelId"] != json.Number("1311864720347271208") ||
			len(def.Edges) != 1 || def.Edges[0].To != "node_1" {
			t.Fatalf("definition = %+v", def)
		}
	}
	if n := s.calls.Load(); n != 1 {
		t.Errorf("workflow-service called %d times, want 1", n)
	}
	if _, err := client.Version(context.Background(), workflowID, 3, "0193a000-0000-7000-8000-00000000ffff"); !errors.Is(err, ErrNotFound) {
		t.Errorf("err = %v: the cache must not serve another user", err)
	}
}

func TestVersionErrors(t *testing.T) {
	cases := map[string]struct {
		status  int
		user    string
		want    error
		wantMsg string
	}{
		"other user":   {http.StatusOK, "0193a000-0000-7000-8000-00000000ffff", ErrNotFound, ""},
		"service down": {http.StatusServiceUnavailable, userID, nil, "status 503 SOME_CODE"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			s := newStack(t)
			s.status = c.status
			client, err := New(s.cfg)
			if err != nil {
				t.Fatal(err)
			}
			_, err = client.Version(context.Background(), workflowID, 3, c.user)
			if c.want != nil && !errors.Is(err, c.want) {
				t.Fatalf("err = %v, want %v", err, c.want)
			}
			if c.wantMsg != "" && (err == nil || !strings.Contains(err.Error(), c.wantMsg)) {
				t.Fatalf("err = %v, want %q", err, c.wantMsg)
			}
			if c.want == nil && errors.Is(err, ErrNotFound) {
				t.Fatalf("err = %v must be transient", err)
			}
		})
	}
}
