package github

import (
	"context"
	"fmt"

	gogithub "github.com/google/go-github/v93/github"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

// CommentIssueInput is one comment to post on an issue.
type CommentIssueInput struct {
	Repo        string `json:"repo" area:"required,templatable,pattern=^[^/]+/[^/]+$,label=github.comment_issue.repo"`
	IssueNumber int    `json:"issueNumber" area:"required,templatable,label=github.comment_issue.issueNumber"`
	Body        string `json:"body" area:"required,templatable,label=github.comment_issue.body"`
}

// CommentIssueOutput is the created comment reference.
type CommentIssueOutput struct {
	ID  int64  `json:"id" area:"label=github.comment_issue.id"`
	URL string `json:"url" area:"type=url,label=github.comment_issue.url"`
}

type CommentIssue struct {
	nc sharednode.NodeContext
}

func NewCommentIssue(nc sharednode.NodeContext) sharednode.Node[CommentIssueInput, CommentIssueOutput] {
	return CommentIssue{nc: nc}
}

func (CommentIssue) Meta() sharednode.Meta {
	return sharednode.Meta{
		Type:        "github.comment_issue",
		Service:     "github",
		Kind:        sharednode.KindReaction,
		Version:     1,
		Cardinality: sharednode.CardinalityOne,
		Requires:    githubRequires(),
	}
}

// Run posts issue comments. GitHub has no idempotency key; at-least-once retries may duplicate comments.
func (c CommentIssue) Run(ctx context.Context, items []CommentIssueInput) ([]CommentIssueOutput, error) {
	client, err := newClient(ctx, c.nc)
	if err != nil {
		return nil, err
	}
	out := make([]CommentIssueOutput, 0, len(items))
	for _, it := range items {
		owner, repo, err := it.target()
		if err != nil {
			return nil, err
		}
		comment, _, err := client.Issues.CreateComment(ctx, owner, repo, it.IssueNumber, gogithub.IssueCommentRequest{Body: it.Body})
		if err != nil {
			return nil, toNodeError(err)
		}
		out = append(out, CommentIssueOutput{
			ID:  comment.GetID(),
			URL: comment.GetHTMLURL(),
		})
	}
	return out, nil
}

func (c CommentIssue) DryRun(_ context.Context, items []CommentIssueInput) ([]CommentIssueOutput, error) {
	out := make([]CommentIssueOutput, len(items))
	for i, it := range items {
		owner, repo, err := it.target()
		if err != nil {
			return nil, err
		}
		out[i] = CommentIssueOutput{
			ID:  0,
			URL: fmt.Sprintf("https://github.com/%s/%s/issues/%d#dry-run", owner, repo, it.IssueNumber),
		}
	}
	return out, nil
}

func (it CommentIssueInput) target() (owner, repo string, err error) {
	owner, repo, err = parseRepo(it.Repo)
	if err != nil {
		return "", "", err
	}
	if it.IssueNumber < 1 {
		return "", "", sharednode.NewError(sharednode.CodeInvalidInput, "issueNumber must be at least 1", false)
	}
	return owner, repo, nil
}
