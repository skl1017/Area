package github_test

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"strings"
	"sync"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

type fakeCredentials struct {
	token string
	err   error
}

func (f fakeCredentials) AccessToken(context.Context) (string, error) {
	if f.err != nil {
		return "", f.err
	}
	return f.token, nil
}

type fakeHTTP struct {
	mu    sync.Mutex
	reqs  []*http.Request
	next  []response
	calls int
}

type response struct {
	status int
	header http.Header
	body   string
}

func (f *fakeHTTP) Push(status int, body string, hdr http.Header) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if hdr == nil {
		hdr = make(http.Header)
	}
	f.next = append(f.next, response{status: status, header: hdr, body: body})
}

func (f *fakeHTTP) Do(req *http.Request) (*http.Response, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reqs = append(f.reqs, req)
	if f.calls >= len(f.next) {
		return &http.Response{StatusCode: http.StatusTeapot, Body: io.NopCloser(strings.NewReader("")), Request: req}, nil
	}
	r := f.next[f.calls]
	f.calls++
	h := r.header
	return &http.Response{
		StatusCode: r.status,
		Header:     h,
		Body:       io.NopCloser(strings.NewReader(r.body)),
		Request:    req,
	}, nil
}

func (f *fakeHTTP) lastRequest() *http.Request {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.reqs) == 0 {
		return nil
	}
	return f.reqs[len(f.reqs)-1]
}

func (f *fakeHTTP) requestCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.reqs)
}

func nodeCtx(httpClient sharednode.HTTPClient) sharednode.NodeContext {
	return sharednode.NodeContext{
		Credentials: fakeCredentials{token: "gh-test"},
		HTTP:        httpClient,
	}
}

func readBody(req *http.Request) string {
	if req == nil || req.Body == nil {
		return ""
	}
	b, _ := io.ReadAll(req.Body)
	_ = req.Body.Close()
	req.Body = io.NopCloser(bytes.NewReader(b))
	return string(b)
}
