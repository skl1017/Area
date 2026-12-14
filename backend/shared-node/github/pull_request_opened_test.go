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

const prListJSON = `[
  {"id": 300, "number": 10, "title": "Feature", "body": "wip", "html_url": "https://github.com/acme/api/pull/10",
   "created_at": "2024-02-01T12:00:00Z", "user": {"login": "bob"}, "draft": false,
   "base": {"ref": "main"}, "head": {"ref": "feat"}},
  {"id": 301, "number": 11, "title": "Draft PR", "draft": true, "html_url": "https://github.com/acme/api/pull/11",
   "created_at": "2024-02-02T12:00:00Z", "user": {"login": "carol"}, "base": {"ref": "dev"}, "head": {"ref": "wip"}}
]`

func TestPullRequestOpenedBaseline(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusOK, prListJSON, http.Header{"Etag": {`"pr1"`}})
	node := github.NewPullRequestOpened(nodeCtx(httpFake))
	events, cursor, err := node.Poll(context.Background(), github.PullRequestOpenedConfig{Repo: "acme/api"}, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 0 {
		t.Fatalf("baseline events = %d, want 0", len(events))
	}
	if !strings.Contains(cursor, `"last":11`) || !strings.Contains(cursor, `"etag"`) {
		t.Fatalf("cursor %q", cursor)
	}
}

func TestPullRequestOpenedEmitsNewPRs(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusOK, prListJSON, http.Header{"Etag": {`"pr2"`}})
	node := github.NewPullRequestOpened(nodeCtx(httpFake))
	cur := `{"etag":"\"pr1\"","last":9}`
	events, cursor, err := node.Poll(context.Background(), github.PullRequestOpenedConfig{Repo: "acme/api"}, cur)
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 2 {
		t.Fatalf("events = %d, want 2", len(events))
	}
	if events[0].Key != "300:opened" || events[0].Data.Number != 10 {
		t.Fatalf("first event = %+v", events[0])
	}
	if events[0].Data.BaseBranch != "main" || events[0].Data.HeadBranch != "feat" {
		t.Fatalf("branches = %q / %q", events[0].Data.BaseBranch, events[0].Data.HeadBranch)
	}
	if events[0].Data.Draft {
		t.Fatal("first PR should not be draft")
	}
	if !events[1].Data.Draft || events[1].Data.Author != "carol" {
		t.Fatalf("second event = %+v", events[1].Data)
	}
	if !strings.Contains(cursor, `"last":11`) {
		t.Fatalf("cursor %q", cursor)
	}
}

func TestPullRequestOpenedNotModified(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusNotModified, "", nil)
	node := github.NewPullRequestOpened(nodeCtx(httpFake))
	cur := `{"etag":"\"pr1\"","last":11}`
	events, next, err := node.Poll(context.Background(), github.PullRequestOpenedConfig{Repo: "acme/api"}, cur)
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 0 || next != cur {
		t.Fatalf("events=%d cursor=%q", len(events), next)
	}
	req := httpFake.lastRequest()
	if req.Header.Get("If-None-Match") != `"pr1"` {
		t.Fatalf("If-None-Match = %q", req.Header.Get("If-None-Match"))
	}
}

func TestPullRequestOpenedSendsAuthorization(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusOK, `[]`, http.Header{"Etag": {`"e"`}})
	node := github.NewPullRequestOpened(nodeCtx(httpFake))
	_, _, err := node.Poll(context.Background(), github.PullRequestOpenedConfig{Repo: "acme/api"}, "")
	if err != nil {
		t.Fatal(err)
	}
	auth := httpFake.lastRequest().Header.Get("Authorization")
	if auth != "Bearer gh-test" && auth != "token gh-test" {
		t.Fatalf("Authorization = %q", auth)
	}
}

func TestPullRequestOpenedInvalidRepo(t *testing.T) {
	node := github.NewPullRequestOpened(nodeCtx(&fakeHTTP{}))
	_, _, err := node.Poll(context.Background(), github.PullRequestOpenedConfig{Repo: "nope"}, "")
	var ne *sharednode.NodeError
	if err == nil || !errors.As(err, &ne) || ne.Code != sharednode.CodeInvalidInput || sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
}

func TestPullRequestOpenedInvalidCursor(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusOK, `[]`, nil)
	node := github.NewPullRequestOpened(nodeCtx(httpFake))
	_, _, err := node.Poll(context.Background(), github.PullRequestOpenedConfig{Repo: "acme/api"}, "not-json")
	var ne *sharednode.NodeError
	if err == nil || !errors.As(err, &ne) || ne.Code != sharednode.CodeInvalidInput {
		t.Fatalf("err = %v", err)
	}
}

func TestPullRequestOpened401NotRetryable(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusUnauthorized, `{"message":"Bad credentials"}`, nil)
	node := github.NewPullRequestOpened(nodeCtx(httpFake))
	_, _, err := node.Poll(context.Background(), github.PullRequestOpenedConfig{Repo: "acme/api"}, "")
	if err == nil || sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
}

func TestPullRequestOpened500Retryable(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusInternalServerError, `{"message":"fail"}`, nil)
	node := github.NewPullRequestOpened(nodeCtx(httpFake))
	_, _, err := node.Poll(context.Background(), github.PullRequestOpenedConfig{Repo: "acme/api"}, "")
	if err == nil || !sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
}
