package main

import (
	"encoding/json"
	"errors"
	"testing"

	"github.com/area/spikes/go-node-contract/nodes"
	"github.com/area/spikes/go-node-contract/services"
)

type fakeHTTP struct{ calls []any }

func (f *fakeHTTP) Post(_ string, body any) (int, error) { f.calls = append(f.calls, body); return 204, nil }

func registry() *nodes.Registry { r := nodes.NewRegistry(); services.Register(r); return r }

func TestCatalogIsDerivedFromCode(t *testing.T) {
	c := registry().ToCatalog()
	if len(c.Nodes) != 5 || c.CatalogHash == "" {
		t.Fatalf("catalog: %+v", c)
	}
	b, _ := json.MarshalIndent(c, "", "  ")
	t.Logf("%s", b)
}

func TestHeterogeneousNodesRunThroughOneInterface(t *testing.T) {
	r := registry()
	http := &fakeHTTP{}
	ctx := nodes.Context{RunID: "run_1", HTTP: http}

	trig, _ := r.Get("github.issue_opened")
	_, _, cursor, _ := trig.Poll(ctx, json.RawMessage(`{"repo":"acme/api"}`), "")
	events, keys, _, err := trig.Poll(ctx, json.RawMessage(`{"repo":"acme/api"}`), cursor)
	if err != nil || len(events) != 1 || keys[0] != "42:opened" {
		t.Fatalf("poll: %v %v %v", events, keys, err)
	}

	cond, _ := r.Get("core.condition")
	res, err := cond.Run(ctx, []json.RawMessage{json.RawMessage(`{"left":["critical"],"operator":"contains","right":"critical"}`)})
	if err != nil || string(res[0]) != `{"result":true}` {
		t.Fatalf("condition: %s %v", res, err)
	}

	send, _ := r.Get("discord.send_message")
	out, err := send.Run(ctx, []json.RawMessage{json.RawMessage(`{"webhookUrl":"https://x","content":"Prod is down"}`)})
	if err != nil || string(out[0]) != `{"status":204}` || len(http.calls) != 1 {
		t.Fatalf("send: %s %v", out, err)
	}
}

func TestOutputsDeclaredPerInstance(t *testing.T) {
	ai, _ := registry().Get("ai.extract")
	outs, err := ai.Outputs(json.RawMessage(`{"fields":["customer","priority"]}`))
	if err != nil || len(outs) != 2 || outs[1].Key != "priority" {
		t.Fatalf("outputs: %+v %v", outs, err)
	}
}

func TestFileAndNodeError(t *testing.T) {
	tr, _ := registry().Get("ai.transcribe")
	_, err := tr.Run(nodes.Context{}, []json.RawMessage{json.RawMessage(`{"audio":{"ref":"s3://a/1","mimeType":"image/png","size":10}}`)})
	var ne *nodes.NodeError
	if !errors.As(err, &ne) || ne.Code != "UNSUPPORTED_FORMAT" || ne.Retryable {
		t.Fatalf("want UNSUPPORTED_FORMAT, got %v", err)
	}
}
