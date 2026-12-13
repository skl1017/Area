package github

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"time"

	gogithub "github.com/google/go-github/v93/github"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

// IssueOpenedConfig is the trigger instance configuration.
type IssueOpenedConfig struct {
	Repo string `json:"repo" area:"required,label=github.issue_opened.repo"`
}

// IssueOpenedEvent is published when a new issue appears in the repository.
type IssueOpenedEvent struct {
	ID        int64     `json:"id" area:"label=github.issue_opened.id"`
	Number    int       `json:"number" area:"label=github.issue_opened.number"`
	Title     string    `json:"title" area:"label=github.issue_opened.title"`
	Body      string    `json:"body" area:"label=github.issue_opened.body"`
	URL       string    `json:"url" area:"type=url,label=github.issue_opened.url"`
	Author    string    `json:"author" area:"label=github.issue_opened.author"`
	Labels    []string  `json:"labels" area:"label=github.issue_opened.labels"`
	CreatedAt time.Time `json:"createdAt" area:"label=github.issue_opened.createdAt"`
}

type issueOpenedCursor struct {
	ETag string `json:"etag"`
	Last int    `json:"last"`
}

type IssueOpened struct {
	nc sharednode.NodeContext
}

func NewIssueOpened(nc sharednode.NodeContext) sharednode.TriggerNode[IssueOpenedConfig, IssueOpenedEvent] {
	return IssueOpened{nc: nc}
}

func (IssueOpened) Meta() sharednode.Meta {
	return sharednode.Meta{
		Type:        "github.issue_opened",
		Service:     "github",
		Kind:        sharednode.KindTrigger,
		Version:     1,
		Cardinality: sharednode.CardinalityOne,
		Requires:    githubRequires(),
	}
}

func (IssueOpened) PollInterval() time.Duration {
	return sharednode.DefaultPollInterval
}

// Poll lists repository issues with ETag caching. An empty cursor is baseline:
// no events are replayed, only the current max issue number and ETag are stored.
// At most 50 issues are read per poll; bursts above that may miss events.
func (t IssueOpened) Poll(ctx context.Context, config IssueOpenedConfig, cursor string) ([]sharednode.TriggerEvent[IssueOpenedEvent], string, error) {
	owner, repo, err := parseRepo(config.Repo)
	if err != nil {
		return nil, "", err
	}
	cur, err := parseIssueOpenedCursor(cursor)
	if err != nil {
		return nil, "", err
	}
	baseline := cursor == ""

	client, err := newClient(ctx, t.nc)
	if err != nil {
		return nil, "", err
	}

	path := fmt.Sprintf("repos/%s/%s/issues?state=all&sort=created&direction=desc&per_page=50", owner, repo)
	req, err := client.NewRequest(ctx, "GET", path, nil)
	if err != nil {
		return nil, "", toNodeError(err)
	}
	if cur.ETag != "" {
		req.Header.Set("If-None-Match", cur.ETag)
	}

	var issues []*gogithub.Issue
	resp, err := client.Do(req, &issues)
	if resp != nil && resp.StatusCode == http.StatusNotModified {
		return nil, cursor, nil
	}
	if err != nil {
		return nil, "", toNodeError(err)
	}

	etag := resp.Header.Get("ETag")
	maxSeen := cur.Last
	candidates := make([]*gogithub.Issue, 0, len(issues))
	for _, issue := range issues {
		if issue == nil || issue.PullRequestLinks != nil {
			continue
		}
		n := issue.GetNumber()
		if n > maxSeen {
			maxSeen = n
		}
		if !baseline && n > cur.Last {
			candidates = append(candidates, issue)
		}
	}

	next := issueOpenedCursor{ETag: etag, Last: maxSeen}
	if etag == "" {
		next.ETag = cur.ETag
	}
	nextCursor, err := encodeIssueOpenedCursor(next)
	if err != nil {
		return nil, "", err
	}
	if baseline || len(candidates) == 0 {
		return nil, nextCursor, nil
	}

	slices.SortFunc(candidates, func(a, b *gogithub.Issue) int {
		return a.GetNumber() - b.GetNumber()
	})

	events := make([]sharednode.TriggerEvent[IssueOpenedEvent], 0, len(candidates))
	for _, issue := range candidates {
		events = append(events, sharednode.TriggerEvent[IssueOpenedEvent]{
			Key:        fmt.Sprintf("%d:opened", issue.GetID()),
			OccurredAt: issue.GetCreatedAt().Time,
			Data:       issueToEvent(issue),
		})
	}
	return events, nextCursor, nil
}

func issueToEvent(issue *gogithub.Issue) IssueOpenedEvent {
	labels := make([]string, 0, len(issue.Labels))
	for _, l := range issue.Labels {
		if l != nil && l.GetName() != "" {
			labels = append(labels, l.GetName())
		}
	}
	author := ""
	if issue.User != nil {
		author = issue.User.GetLogin()
	}
	return IssueOpenedEvent{
		ID:        issue.GetID(),
		Number:    issue.GetNumber(),
		Title:     issue.GetTitle(),
		Body:      issue.GetBody(),
		URL:       issue.GetHTMLURL(),
		Author:    author,
		Labels:    labels,
		CreatedAt: issue.GetCreatedAt().Time,
	}
}

func parseIssueOpenedCursor(cursor string) (issueOpenedCursor, error) {
	if cursor == "" {
		return issueOpenedCursor{}, nil
	}
	var cur issueOpenedCursor
	if err := json.Unmarshal([]byte(cursor), &cur); err != nil {
		return issueOpenedCursor{}, sharednode.NewError(sharednode.CodeInvalidInput, "invalid poll cursor", false)
	}
	return cur, nil
}

func encodeIssueOpenedCursor(cur issueOpenedCursor) (string, error) {
	b, err := json.Marshal(cur)
	if err != nil {
		return "", err
	}
	return string(b), nil
}
