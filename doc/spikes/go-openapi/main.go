// Spike: OpenAPI 3.1 generated from Go handlers with huma, RFC 9457 errors.
package main

import (
	"context"
	"fmt"
	"net/http"
	"sync"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"
)

type Node struct {
	ID     string         `json:"id" pattern:"^[a-z][a-z0-9_]*$" doc:"Node id, referenced as {{ id.key }}"`
	Type   string         `json:"type" example:"discord.send_message"`
	Config map[string]any `json:"config,omitempty"`
}

type Edge struct {
	From   string `json:"from"`
	To     string `json:"to"`
	Branch string `json:"branch,omitempty" enum:"true,false"`
}

type Workflow struct {
	ID      string `json:"id" readOnly:"true"`
	Name    string `json:"name" minLength:"1" maxLength:"80"`
	Trigger Node   `json:"trigger"`
	Nodes   []Node `json:"nodes"`
	Edges   []Edge `json:"edges"`
}

type CreateInput struct {
	Body Workflow
}

type WorkflowOutput struct {
	Body Workflow
}

type GetInput struct {
	ID string `path:"id"`
}

type store struct {
	mu sync.Mutex
	m  map[string]Workflow
}

func NewAPI(mux *http.ServeMux) huma.API {
	api := humago.New(mux, huma.DefaultConfig("AREA workflow-service", "0.1.0"))
	s := &store{m: map[string]Workflow{}}

	huma.Register(api, huma.Operation{
		OperationID: "createWorkflow", Method: http.MethodPost, Path: "/api/v1/workflows",
		Summary: "Create a workflow", DefaultStatus: http.StatusCreated,
		Errors: []int{http.StatusUnprocessableEntity},
	}, func(ctx context.Context, in *CreateInput) (*WorkflowOutput, error) {
		// Business rule the schema cannot express: exactly one condition max.
		conds := 0
		for _, n := range in.Body.Nodes {
			if n.Type == "core.condition" {
				conds++
			}
		}
		if conds > 1 {
			return nil, huma.Error422UnprocessableEntity("invalid workflow",
				&huma.ErrorDetail{Location: "body.nodes", Message: "at most one condition", Value: conds})
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		in.Body.ID = fmt.Sprintf("wf_%d", len(s.m)+1)
		s.m[in.Body.ID] = in.Body
		return &WorkflowOutput{Body: in.Body}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "getWorkflow", Method: http.MethodGet, Path: "/api/v1/workflows/{id}",
		Summary: "Get a workflow", Errors: []int{http.StatusNotFound},
	}, func(ctx context.Context, in *GetInput) (*WorkflowOutput, error) {
		s.mu.Lock()
		defer s.mu.Unlock()
		w, ok := s.m[in.ID]
		if !ok {
			return nil, huma.Error404NotFound("workflow " + in.ID + " not found")
		}
		return &WorkflowOutput{Body: w}, nil
	})
	return api
}

func main() {
	mux := http.NewServeMux()
	NewAPI(mux)
	fmt.Println("listening on :8080 (docs on /docs, spec on /openapi.json)")
	_ = http.ListenAndServe(":8080", mux)
}
