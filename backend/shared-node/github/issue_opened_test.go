package github_test

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/shared-node/github"
)

const issueListJSON = `[
  {"id": 100, "number": 5, "title": "Bug", "body": "details", "html_url": "https://github.com/acme/api/issues/5",
   "created_at": "2024-01-15T10:00:00Z", "user": {"login": "alice"}, "labels": [{"name": "critical"}]},
  {"id": 200, "number": 6, "title": "PR", "pull_request": {}, "html_url": "https://github.com/acme/api/pull/6"}
]`

func TestIssueOpenedBaseline(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusOK, issueListJSON, http.Header{"Etag": {`"v1"`}})
	node := github.NewIssueOpened(nodeCtx(httpFake))
	events, cursor, err := node.Poll(context.Background(), github.IssueOpenedConfig{Repo: "acme/api"}, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 0 {
		t.Fatalf("baseline events = %d, want 0", len(events))
	}
	if cursor == "" || cursor == "{}" {
		t.Fatalf("cursor = %q, want etag and last", cursor)
	}
	if !strings.Contains(cursor, `"last":5`) || !strings.Contains(cursor, `"etag"`) {
		t.Fatalf("cursor %q missing last or etag", cursor)
	}
}

func TestIssueOpenedEmitsNewIssues(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusOK, issueListJSON, http.Header{"Etag": {`"v2"`}})
	node := github.NewIssueOpened(nodeCtx(httpFake))
	cur := `{"etag":"\"v1\"","last":4}`
	events, cursor, err := node.Poll(context.Background(), github.IssueOpenedConfig{Repo: "acme/api"}, cur)
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 1 {
		t.Fatalf("events = %d, want 1", len(events))
	}
	if events[0].Key != "100:opened" {
		t.Fatalf("key = %q", events[0].Key)
	}
	if events[0].Data.Number != 5 || events[0].Data.Title != "Bug" {
		t.Fatalf("data = %+v", events[0].Data)
	}
	if events[0].Data.Labels[0] != "critical" {
		t.Fatalf("labels = %v", events[0].Data.Labels)
	}
	if !strings.Contains(cursor, `"last":5`) {
		t.Fatalf("cursor %q", cursor)
	}
}

func TestIssueOpenedNotModified(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusNotModified, "", nil)
	node := github.NewIssueOpened(nodeCtx(httpFake))
	cur := `{"etag":"\"v1\"","last":5}`
	events, next, err := node.Poll(context.Background(), github.IssueOpenedConfig{Repo: "acme/api"}, cur)
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 0 || next != cur {
		t.Fatalf("events=%d cursor=%q", len(events), next)
	}
	req := httpFake.lastRequest()
	if req.Header.Get("If-None-Match") != `"v1"` {
		t.Fatalf("If-None-Match = %q", req.Header.Get("If-None-Match"))
	}
}

func TestIssueOpenedSendsAuthorization(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusOK, `[]`, http.Header{"Etag": {`"e"`}})
	node := github.NewIssueOpened(nodeCtx(httpFake))
	_, _, err := node.Poll(context.Background(), github.IssueOpenedConfig{Repo: "acme/api"}, "")
	if err != nil {
		t.Fatal(err)
	}
	auth := httpFake.lastRequest().Header.Get("Authorization")
	if auth != "Bearer gh-test" && auth != "token gh-test" {
		t.Fatalf("Authorization = %q", auth)
	}
}

func TestIssueOpenedInvalidRepo(t *testing.T) {
	node := github.NewIssueOpened(nodeCtx(&fakeHTTP{}))
	_, _, err := node.Poll(context.Background(), github.IssueOpenedConfig{Repo: "nope"}, "")
	var ne *sharednode.NodeError
	if err == nil || !errors.As(err, &ne) || ne.Code != sharednode.CodeInvalidInput || sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
}

func TestIssueOpened401NotRetryable(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusUnauthorized, `{"message":"Bad credentials"}`, nil)
	node := github.NewIssueOpened(nodeCtx(httpFake))
	_, _, err := node.Poll(context.Background(), github.IssueOpenedConfig{Repo: "acme/api"}, "")
	if err == nil || sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
}

func TestIssueOpened500Retryable(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusInternalServerError, `{"message":"fail"}`, nil)
	node := github.NewIssueOpened(nodeCtx(httpFake))
	_, _, err := node.Poll(context.Background(), github.IssueOpenedConfig{Repo: "acme/api"}, "")
	if err == nil || !sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
}
