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

func TestCommentIssueRun(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusCreated, `{"id": 9001, "html_url": "https://github.com/acme/api/issues/42#issuecomment-9001"}`, nil)
	node := github.NewCommentIssue(nodeCtx(httpFake))
	out, err := node.Run(context.Background(), []github.CommentIssueInput{
		{Repo: "acme/api", IssueNumber: 42, Body: "Hello"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 1 || out[0].ID != 9001 {
		t.Fatalf("out = %+v", out)
	}
	req := httpFake.lastRequest()
	if req.Method != http.MethodPost {
		t.Fatalf("method = %s", req.Method)
	}
	if !strings.Contains(req.URL.Path, "/repos/acme/api/issues/42/comments") {
		t.Fatalf("path = %s", req.URL.Path)
	}
	if !strings.Contains(readBody(req), "Hello") {
		t.Fatalf("body = %q", readBody(req))
	}
}

func TestCommentIssueDryRunNoHTTP(t *testing.T) {
	httpFake := &fakeHTTP{}
	node := github.NewCommentIssue(nodeCtx(httpFake))
	out, err := node.DryRun(context.Background(), []github.CommentIssueInput{
		{Repo: "acme/api", IssueNumber: 7, Body: "x"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if httpFake.requestCount() != 0 {
		t.Fatal("DryRun must not call GitHub")
	}
	if !strings.Contains(out[0].URL, "/issues/7") {
		t.Fatalf("url = %q", out[0].URL)
	}
}

func TestCommentIssue404NotRetryable(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusNotFound, `{"message":"Not Found"}`, nil)
	node := github.NewCommentIssue(nodeCtx(httpFake))
	_, err := node.Run(context.Background(), []github.CommentIssueInput{
		{Repo: "acme/api", IssueNumber: 1, Body: "x"},
	})
	if err == nil || sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
	var ne *sharednode.NodeError
	if !errors.As(err, &ne) || ne.Code != "NOT_FOUND" {
		t.Fatalf("err = %v", err)
	}
}

func TestCommentIssue422NotRetryable(t *testing.T) {
	httpFake := &fakeHTTP{}
	httpFake.Push(http.StatusUnprocessableEntity, `{"message":"Validation Failed"}`, nil)
	node := github.NewCommentIssue(nodeCtx(httpFake))
	_, err := node.Run(context.Background(), []github.CommentIssueInput{
		{Repo: "acme/api", IssueNumber: 1, Body: ""},
	})
	if err == nil || sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
	var ne *sharednode.NodeError
	if !errors.As(err, &ne) || ne.Code != sharednode.CodeInvalidInput {
		t.Fatalf("err = %v", err)
	}
}
