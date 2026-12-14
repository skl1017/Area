package github

import (
	"context"
	"fmt"
	"strings"

	gogithub "github.com/google/go-github/v93/github"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

// CreateIssueInput is one issue to create in a repository.
type CreateIssueInput struct {
	Repo   string `json:"repo" area:"required,templatable,pattern=^[^/]+/[^/]+$,label=github.create_issue.repo"`
	Title  string `json:"title" area:"required,templatable,label=github.create_issue.title"`
	Body   string `json:"body" area:"templatable,label=github.create_issue.body"`
	Labels string `json:"labels" area:"templatable,label=github.create_issue.labels"`
}

// CreateIssueOutput is the created issue reference.
type CreateIssueOutput struct {
	ID     int64  `json:"id" area:"label=github.create_issue.id"`
	Number int    `json:"number" area:"label=github.create_issue.number"`
	URL    string `json:"url" area:"type=url,label=github.create_issue.url"`
}

type CreateIssue struct {
	nc sharednode.NodeContext
}

func NewCreateIssue(nc sharednode.NodeContext) sharednode.Node[CreateIssueInput, CreateIssueOutput] {
	return CreateIssue{nc: nc}
}

func (CreateIssue) Meta() sharednode.Meta {
	return sharednode.Meta{
		Type:        "github.create_issue",
		Service:     "github",
		Kind:        sharednode.KindReaction,
		Version:     1,
		Cardinality: sharednode.CardinalityOne,
		Requires:    githubRequires(),
	}
}

// Run creates repository issues. GitHub has no idempotency key; at-least-once retries may duplicate issues.
func (c CreateIssue) Run(ctx context.Context, items []CreateIssueInput) ([]CreateIssueOutput, error) {
	client, err := newClient(ctx, c.nc)
	if err != nil {
		return nil, err
	}
	out := make([]CreateIssueOutput, 0, len(items))
	for _, it := range items {
		owner, repo, err := it.target()
		if err != nil {
			return nil, err
		}
		createReq := gogithub.CreateIssueRequest{
			Title:  it.Title,
			Labels: parseLabelList(it.Labels),
		}
		if it.Body != "" {
			createReq.Body = &it.Body
		}
		issue, _, err := client.Issues.Create(ctx, owner, repo, createReq)
		if err != nil {
			return nil, toNodeError(err)
		}
		out = append(out, CreateIssueOutput{
			ID:     issue.GetID(),
			Number: issue.GetNumber(),
			URL:    issue.GetHTMLURL(),
		})
	}
	return out, nil
}

func (c CreateIssue) DryRun(_ context.Context, items []CreateIssueInput) ([]CreateIssueOutput, error) {
	out := make([]CreateIssueOutput, len(items))
	for i, it := range items {
		owner, repo, err := it.target()
		if err != nil {
			return nil, err
		}
		// A positive placeholder so later steps can use {{ node.number }} in
		// test mode (comment_issue rejects issueNumber < 1).
		const dryRunNumber = 1
		out[i] = CreateIssueOutput{
			ID:     0,
			Number: dryRunNumber,
			URL:    fmt.Sprintf("https://github.com/%s/%s/issues/%d#dry-run", owner, repo, dryRunNumber),
		}
	}
	return out, nil
}

func (it CreateIssueInput) target() (owner, repo string, err error) {
	owner, repo, err = parseRepo(it.Repo)
	if err != nil {
		return "", "", err
	}
	if strings.TrimSpace(it.Title) == "" {
		return "", "", sharednode.NewError(sharednode.CodeInvalidInput, "title is required", false)
	}
	return owner, repo, nil
}

func parseLabelList(labels string) []string {
	if labels == "" {
		return nil
	}
	var out []string
	for part := range strings.SplitSeq(labels, ",") {
		s := strings.TrimSpace(part)
		if s != "" {
			out = append(out, s)
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}
