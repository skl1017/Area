package github

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"time"

	gogithub "github.com/google/go-github/v93/github"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

// PullRequestOpenedConfig is the trigger instance configuration.
type PullRequestOpenedConfig struct {
	Repo string `json:"repo" area:"required,pattern=^[^/]+/[^/]+$,label=github.pull_request_opened.repo"`
}

// PullRequestOpenedEvent is published when a new pull request appears in the repository.
type PullRequestOpenedEvent struct {
	ID         int64     `json:"id" area:"label=github.pull_request_opened.id"`
	Number     int       `json:"number" area:"label=github.pull_request_opened.number"`
	Title      string    `json:"title" area:"label=github.pull_request_opened.title"`
	Body       string    `json:"body" area:"label=github.pull_request_opened.body"`
	URL        string    `json:"url" area:"type=url,label=github.pull_request_opened.url"`
	Author     string    `json:"author" area:"label=github.pull_request_opened.author"`
	BaseBranch string    `json:"baseBranch" area:"label=github.pull_request_opened.baseBranch"`
	HeadBranch string    `json:"headBranch" area:"label=github.pull_request_opened.headBranch"`
	Draft      bool      `json:"draft" area:"label=github.pull_request_opened.draft"`
	CreatedAt  time.Time `json:"createdAt" area:"label=github.pull_request_opened.createdAt"`
}

type PullRequestOpened struct {
	nc sharednode.NodeContext
}

func NewPullRequestOpened(nc sharednode.NodeContext) sharednode.TriggerNode[PullRequestOpenedConfig, PullRequestOpenedEvent] {
	return PullRequestOpened{nc: nc}
}

func (PullRequestOpened) Meta() sharednode.Meta {
	return sharednode.Meta{
		Type:        "github.pull_request_opened",
		Service:     "github",
		Kind:        sharednode.KindTrigger,
		Version:     1,
		Cardinality: sharednode.CardinalityOne,
		Requires:    githubRequires(),
	}
}

func (PullRequestOpened) PollInterval() time.Duration {
	return sharednode.DefaultPollInterval
}

// Poll lists repository pull requests with ETag caching. An empty cursor is baseline:
// no events are replayed, only the current max PR number and ETag are stored.
// At most 50 pull requests are read per poll; bursts above that may miss events.
func (t PullRequestOpened) Poll(ctx context.Context, config PullRequestOpenedConfig, cursor string) ([]sharednode.TriggerEvent[PullRequestOpenedEvent], string, error) {
	owner, repo, err := parseRepo(config.Repo)
	if err != nil {
		return nil, "", err
	}
	cur, err := parsePollCursor(cursor)
	if err != nil {
		return nil, "", err
	}
	baseline := cursor == ""

	client, err := newClient(ctx, t.nc)
	if err != nil {
		return nil, "", err
	}

	path := fmt.Sprintf("repos/%s/%s/pulls?state=all&sort=created&direction=desc&per_page=50", owner, repo)
	req, err := client.NewRequest(ctx, "GET", path, nil)
	if err != nil {
		return nil, "", toNodeError(err)
	}
	if cur.ETag != "" {
		req.Header.Set("If-None-Match", cur.ETag)
	}

	var pulls []*gogithub.PullRequest
	resp, err := client.Do(req, &pulls)
	if resp != nil && resp.StatusCode == http.StatusNotModified {
		return nil, cursor, nil
	}
	if err != nil {
		return nil, "", toNodeError(err)
	}

	etag := resp.Header.Get("ETag")
	maxSeen := cur.Last
	candidates := make([]*gogithub.PullRequest, 0, len(pulls))
	for _, pr := range pulls {
		if pr == nil {
			continue
		}
		n := pr.GetNumber()
		if n > maxSeen {
			maxSeen = n
		}
		if !baseline && n > cur.Last {
			candidates = append(candidates, pr)
		}
	}

	next := pollCursor{ETag: etag, Last: maxSeen}
	if etag == "" {
		next.ETag = cur.ETag
	}
	nextCursor, err := encodePollCursor(next)
	if err != nil {
		return nil, "", err
	}
	if baseline || len(candidates) == 0 {
		return nil, nextCursor, nil
	}

	slices.SortFunc(candidates, func(a, b *gogithub.PullRequest) int {
		return a.GetNumber() - b.GetNumber()
	})

	events := make([]sharednode.TriggerEvent[PullRequestOpenedEvent], 0, len(candidates))
	for _, pr := range candidates {
		events = append(events, sharednode.TriggerEvent[PullRequestOpenedEvent]{
			Key:        fmt.Sprintf("%d:opened", pr.GetID()),
			OccurredAt: pr.GetCreatedAt().Time,
			Data:       pullRequestToEvent(pr),
		})
	}
	return events, nextCursor, nil
}

func pullRequestToEvent(pr *gogithub.PullRequest) PullRequestOpenedEvent {
	author := ""
	if pr.User != nil {
		author = pr.User.GetLogin()
	}
	baseBranch := ""
	if pr.Base != nil {
		baseBranch = pr.Base.GetRef()
	}
	headBranch := ""
	if pr.Head != nil {
		headBranch = pr.Head.GetRef()
	}
	return PullRequestOpenedEvent{
		ID:         pr.GetID(),
		Number:     pr.GetNumber(),
		Title:      pr.GetTitle(),
		Body:       pr.GetBody(),
		URL:        pr.GetHTMLURL(),
		Author:     author,
		BaseBranch: baseBranch,
		HeadBranch: headBranch,
		Draft:      pr.GetDraft(),
		CreatedAt:  pr.GetCreatedAt().Time,
	}
}
