package sharednode

import (
	"errors"
	"fmt"
)

// Error codes shared by the engine and the built-in nodes. A node may use its
// own codes, in SCREAMING_SNAKE_CASE.
const (
	// CodeMissingValue: a required input resolved to no value. Never retryable.
	CodeMissingValue = "MISSING_VALUE"
	// CodeInvalidInput: an input value cannot be used as given.
	CodeInvalidInput = "INVALID_INPUT"
	// CodeUnsupportedOperator: a condition operator the node does not know.
	CodeUnsupportedOperator = "UNSUPPORTED_OPERATOR"
	// CodeInvalidOutput: a node broke its contract (item count, non-object item).
	CodeInvalidOutput = "INVALID_OUTPUT"
)

// NodeError is how a node reports a failure: returned as the error of Run,
// Poll or ParseWebhook, never inside the published items. A non-retryable
// error stops the run and the following nodes are skipped; a retryable one
// makes the run retry with backoff.
type NodeError struct {
	Code      string
	Message   string
	Retryable bool
	Err       error
}

func NewError(code, message string, retryable bool) *NodeError {
	return &NodeError{Code: code, Message: message, Retryable: retryable}
}

func (e *NodeError) Error() string {
	if e == nil {
		return "<nil NodeError>"
	}
	if e.Err != nil {
		return fmt.Sprintf("%s: %s: %v", e.Code, e.Message, e.Err)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

func (e *NodeError) Unwrap() error { return e.Err }

// IsRetryable tells the engine whether a failed node should be retried. A
// NodeError carries its own answer. Any other error, a timeout included, is
// treated as transient: retries are bounded (5 s, 30 s, 5 min, then q.dead).
// A nil *NodeError returned as an error is a node bug: it is not retried.
func IsRetryable(err error) bool {
	if err == nil {
		return false
	}
	var ne *NodeError
	if errors.As(err, &ne) {
		return ne != nil && ne.Retryable
	}
	return true
}
