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

func TestCreateIssueRun(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusCreated, `{"id": 8001, "number": 12, "html_url": "https://github.com/acme/api/issues/12"}`, nil)
	node := github.NewCreateIssue(nodeCtx(httpFake))
	out, err := node.Run(context.Background(), []github.CreateIssueInput{
		{Repo: "acme/api", Title: "Fix it", Body: "Details", Labels: "bug, critical"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 1 || out[0].ID != 8001 || out[0].Number != 12 {
		t.Fatalf("out = %+v", out)
	}
	req := httpFake.lastRequest()
	if req.Method != http.MethodPost {
		t.Fatalf("method = %s", req.Method)
	}
	if !strings.Contains(req.URL.Path, "/repos/acme/api/issues") {
		t.Fatalf("path = %s", req.URL.Path)
	}
	body := readBody(req)
	if !strings.Contains(body, "Fix it") || !strings.Contains(body, "bug") {
		t.Fatalf("body = %q", body)
	}
}

func TestCreateIssueDryRunNoHTTP(t *testing.T) {
	httpFake := &fakeHTTP{}
	node := github.NewCreateIssue(nodeCtx(httpFake))
	out, err := node.DryRun(context.Background(), []github.CreateIssueInput{
		{Repo: "acme/api", Title: "T", Body: "b"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if httpFake.requestCount() != 0 {
		t.Fatal("DryRun must not call GitHub")
	}
	if out[0].Number < 1 {
		t.Fatalf("dry-run number = %d, want a positive placeholder for {{ node.number }}", out[0].Number)
	}
	if !strings.Contains(out[0].URL, "/issues/1#dry-run") {
		t.Fatalf("url = %q", out[0].URL)
	}
}

func TestCreateIssueEmptyTitleNotRetryable(t *testing.T) {
	httpFake := &fakeHTTP{}
	node := github.NewCreateIssue(nodeCtx(httpFake))
	_, err := node.Run(context.Background(), []github.CreateIssueInput{
		{Repo: "acme/api", Title: "  "},
	})
	if err == nil || sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
	var ne *sharednode.NodeError
	if !errors.As(err, &ne) || ne.Code != sharednode.CodeInvalidInput {
		t.Fatalf("err = %v", err)
	}
	if httpFake.requestCount() != 0 {
		t.Fatal("must not call GitHub")
	}
}

func TestCreateIssueInvalidRepo(t *testing.T) {
	node := github.NewCreateIssue(nodeCtx(&fakeHTTP{}))
	_, err := node.Run(context.Background(), []github.CreateIssueInput{
		{Repo: "nope", Title: "T"},
	})
	var ne *sharednode.NodeError
	if err == nil || !errors.As(err, &ne) || ne.Code != sharednode.CodeInvalidInput {
		t.Fatalf("err = %v", err)
	}
}

func TestCreateIssue404NotRetryable(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusNotFound, `{"message":"Not Found"}`, nil)
	node := github.NewCreateIssue(nodeCtx(httpFake))
	_, err := node.Run(context.Background(), []github.CreateIssueInput{
		{Repo: "acme/api", Title: "T"},
	})
	if err == nil || sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
}

func TestCreateIssue422NotRetryable(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusUnprocessableEntity, `{"message":"Validation Failed"}`, nil)
	node := github.NewCreateIssue(nodeCtx(httpFake))
	_, err := node.Run(context.Background(), []github.CreateIssueInput{
		{Repo: "acme/api", Title: "T"},
	})
	if err == nil || sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
}

func TestCreateIssue500Retryable(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusInternalServerError, `{"message":"fail"}`, nil)
	node := github.NewCreateIssue(nodeCtx(httpFake))
	_, err := node.Run(context.Background(), []github.CreateIssueInput{
		{Repo: "acme/api", Title: "T"},
	})
	if err == nil || !sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
}
