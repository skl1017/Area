package rabbit

import "testing"

func TestRetryQueueForAttempt(t *testing.T) {
	tests := []struct {
		attempt int
		queue   string
		ok      bool
	}{
		{1, "q.retry.5s", true},
		{2, "q.retry.30s", true},
		{3, "q.retry.5m", true},
		{0, "", false},
		{4, "", false},
	}
	for _, tc := range tests {
		q, ok := RetryQueueForAttempt(tc.attempt)
		if q != tc.queue || ok != tc.ok {
			t.Fatalf("attempt %d: got %q, %v; want %q, %v", tc.attempt, q, ok, tc.queue, tc.ok)
		}
	}
}