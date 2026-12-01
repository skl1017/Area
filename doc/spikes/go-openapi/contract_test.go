package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/getkin/kin-openapi/openapi3filter"
	"github.com/getkin/kin-openapi/routers/gorillamux"
)

// Every response the clients may receive is checked against the published
// spec: a handler that drifts from its description fails this test.
func TestResponsesMatchSpec(t *testing.T) {
	mux := http.NewServeMux()
	api := NewAPI(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()

	spec30, _ := api.OpenAPI().Downgrade() // kin-openapi validates 3.0
	doc, err := openapi3.NewLoader().LoadFromData(spec30)
	if err != nil {
		t.Fatal(err)
	}
	doc.Servers = openapi3.Servers{{URL: srv.URL}}
	router, err := gorillamux.NewRouter(doc)
	if err != nil {
		t.Fatal(err)
	}

	cases := []struct{ method, path, body string; want int }{
		{"POST", "/api/v1/workflows", `{"name":"demo","trigger":{"id":"trigger","type":"github.issue_opened"},"nodes":[{"id":"node_1","type":"discord.send_message"}],"edges":[{"from":"trigger","to":"node_1"}]}`, 201},
		{"POST", "/api/v1/workflows", `{"name":"x","trigger":{"id":"trigger","type":"t"},"nodes":[{"id":"c1","type":"core.condition"},{"id":"c2","type":"core.condition"}],"edges":[]}`, 422},
		{"POST", "/api/v1/workflows", `{"name":"","trigger":{"id":"BAD","type":"t"},"nodes":[],"edges":[]}`, 422},
		{"GET", "/api/v1/workflows/wf_1", "", 200},
		{"GET", "/api/v1/workflows/nope", "", 404},
	}
	for _, c := range cases {
		req, _ := http.NewRequest(c.method, srv.URL+c.path, strings.NewReader(c.body))
		req.Header.Set("Content-Type", "application/json")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(res.Body)
		if res.StatusCode != c.want {
			t.Fatalf("%s %s: want %d got %d %s", c.method, c.path, c.want, res.StatusCode, body)
		}
		route, params, err := router.FindRoute(req)
		if err != nil {
			t.Fatal(err)
		}
		// huma documents a catch-all "default" error response, which would
		// accept any status: require every status to be listed explicitly.
		if route.Operation.Responses.Status(res.StatusCode) == nil {
			t.Errorf("%s %s returned %d, which the spec does not document", c.method, c.path, res.StatusCode)
		}
		in := &openapi3filter.RequestValidationInput{Request: req, PathParams: params, Route: route,
			Options: &openapi3filter.Options{AuthenticationFunc: openapi3filter.NoopAuthenticationFunc}}
		out := &openapi3filter.ResponseValidationInput{RequestValidationInput: in, Status: res.StatusCode,
			Header: res.Header, Body: io.NopCloser(bytes.NewReader(body))}
		if err := openapi3filter.ValidateResponse(context.Background(), out); err != nil {
			t.Errorf("%s %s %d does not match spec: %v", c.method, c.path, res.StatusCode, err)
		}
		t.Logf("%s %s -> %d %s %s", c.method, c.path, res.StatusCode, res.Header.Get("Content-Type"), bytes.TrimSpace(body)[:min(len(bytes.TrimSpace(body)), 160)])
	}

	spec31, _ := json.MarshalIndent(api.OpenAPI(), "", "  ")
	_ = os.WriteFile("openapi.json", spec31, 0o644)
}
