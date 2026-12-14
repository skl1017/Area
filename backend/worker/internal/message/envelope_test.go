package message

import (
	"encoding/json"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestNewRoundTrip(t *testing.T) {
	env, err := New("catalog.announced", map[string]string{"a": "b"})
	if err != nil {
		t.Fatal(err)
	}
	body, err := json.Marshal(env)
	if err != nil {
		t.Fatal(err)
	}
	got, err := Decode(body, "catalog.announced")
	if err != nil {
		t.Fatal(err)
	}
	if got.MessageID != env.MessageID || got.Attempt != 1 || got.SchemaVersion != 1 {
		t.Errorf("decoded %+v, want the envelope sent", got)
	}
	if string(got.Data) != `{"a":"b"}` {
		t.Errorf("data = %s", got.Data)
	}
}

func TestTimestampFormat(t *testing.T) {
	ts := Timestamp{time.Date(2026, 12, 8, 11, 0, 0, 120_456_789, time.FixedZone("CET", 3600))}
	b, err := json.Marshal(ts)
	if err != nil {
		t.Fatal(err)
	}
	if want := `"2026-12-08T10:00:00.120Z"`; string(b) != want {
		t.Errorf("got %s, want %s (UTC, milliseconds)", b, want)
	}
	env, err := New("x.y", struct{}{})
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(env)
	if !regexp.MustCompile(`"occurredAt":"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"`).Match(body) {
		t.Errorf("occurredAt not RFC 3339 UTC ms in %s", body)
	}
}

func TestDecodeRejects(t *testing.T) {
	valid := map[string]any{
		"messageId":     "0193a6f0-7c1e-7a11-9d0e-6f1c2b3a4d5e",
		"type":          "workflow.run",
		"schemaVersion": 1,
		"occurredAt":    "2026-12-08T10:00:00.000Z",
		"attempt":       1,
		"data":          map[string]any{},
	}
	tests := map[string]struct {
		key   string
		value any
		want  string
	}{
		"wrong type":      {"type", "run.started", "type"},
		"schema version":  {"schemaVersion", 2, "schemaVersion"},
		"attempt zero":    {"attempt", 0, "attempt"},
		"bad message id":  {"messageId", "nope", "messageId"},
		"no occurredAt":   {"occurredAt", nil, "occurredAt"},
		"data not object": {"data", []int{1}, "data"},
		"data missing":    {"data", nil, "data"},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			m := map[string]any{}
			for k, v := range valid {
				m[k] = v
			}
			if tc.value == nil {
				delete(m, tc.key)
			} else {
				m[tc.key] = tc.value
			}
			body, _ := json.Marshal(m)
			_, err := Decode(body, "workflow.run")
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("err = %v, want one about %s", err, tc.want)
			}
		})
	}

	body, _ := json.Marshal(valid)
	if _, err := Decode(body, "workflow.run"); err != nil {
		t.Errorf("valid envelope rejected: %v", err)
	}
	if _, err := Decode([]byte("{not json"), "workflow.run"); err == nil {
		t.Error("broken JSON accepted")
	}
}

func TestNextAttempt(t *testing.T) {
	body := []byte(`{"messageId":"m","attempt":2,"data":{"big":1311864720347271208},"extra":"kept"}`)
	out, attempt, err := NextAttempt(body)
	if err != nil || attempt != 3 {
		t.Fatalf("attempt = %d, err = %v", attempt, err)
	}
	var got map[string]json.RawMessage
	if err := json.Unmarshal(out, &got); err != nil {
		t.Fatal(err)
	}
	if string(got["attempt"]) != "3" || string(got["data"]) != `{"big":1311864720347271208}` || string(got["extra"]) != `"kept"` {
		t.Errorf("out = %s", out)
	}
	for _, bad := range []string{`{`, `{"attempt":0}`, `{"attempt":"1"}`, `{}`} {
		if _, _, err := NextAttempt([]byte(bad)); err == nil {
			t.Errorf("NextAttempt(%s) accepted", bad)
		}
	}
}
