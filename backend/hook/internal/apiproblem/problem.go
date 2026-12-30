// Package apiproblem formats RFC 9457 error bodies for AREA APIs.
package apiproblem

import (
	"fmt"
	"net/http"
	"strings"
)

// Error is one field-level validation failure.
type Error struct {
	Location string `json:"location"`
	Code     string `json:"code"`
	Message  string `json:"message"`
}

// Problem is an AREA problem+json document.
type Problem struct {
	Type   string  `json:"type"`
	Title  string  `json:"title"`
	Status int     `json:"status"`
	Code   string  `json:"code"`
	Detail string  `json:"detail,omitempty"`
	Errors []Error `json:"errors,omitempty"`
}

// WebhookInUse is 409 WEBHOOK_IN_USE with referencing workflow ids.
type WebhookInUse struct {
	Type        string   `json:"type"`
	Title       string   `json:"title"`
	Status      int      `json:"status"`
	Code        string   `json:"code"`
	WorkflowIDs []string `json:"workflowIds"`
}

func (p *Problem) Error() string {
	if p.Detail != "" {
		return p.Detail
	}
	return p.Title
}

// GetStatus implements huma.StatusError.
func (p *Problem) GetStatus() int {
	return p.Status
}

// ContentType implements huma.ContentTypeFilter.
func (p *Problem) ContentType(ct string) string {
	if ct == "application/json" {
		return "application/problem+json"
	}
	return ct
}

func problemType(code string) string {
	return "/problems/" + strings.ToLower(strings.ReplaceAll(code, "_", "-"))
}

// Unauthorized is 401 UNAUTHORIZED.
func Unauthorized() *Problem {
	return &Problem{
		Type:   problemType("UNAUTHORIZED"),
		Title:  "Unauthorized",
		Status: http.StatusUnauthorized,
		Code:   "UNAUTHORIZED",
	}
}

// NotFound is 404 NOT_FOUND.
func NotFound() *Problem {
	return &Problem{
		Type:   problemType("NOT_FOUND"),
		Title:  "Not found",
		Status: http.StatusNotFound,
		Code:   "NOT_FOUND",
	}
}

// ValidationFailed is 422 VALIDATION_FAILED.
func ValidationFailed(errors []Error) *Problem {
	return &Problem{
		Type:   problemType("VALIDATION_FAILED"),
		Title:  "Validation failed",
		Status: http.StatusUnprocessableEntity,
		Code:   "VALIDATION_FAILED",
		Errors: errors,
	}
}

// WebhookInUseProblem is 409 WEBHOOK_IN_USE.
func WebhookInUseProblem(workflowIDs []string) *WebhookInUse {
	return &WebhookInUse{
		Type:        problemType("WEBHOOK_IN_USE"),
		Title:       "Webhook in use",
		Status:      http.StatusConflict,
		Code:        "WEBHOOK_IN_USE",
		WorkflowIDs: workflowIDs,
	}
}

func (p *WebhookInUse) Error() string  { return p.Title }
func (p *WebhookInUse) GetStatus() int { return p.Status }

// ContentType implements huma.ContentTypeFilter.
func (p *WebhookInUse) ContentType(ct string) string {
	if ct == "application/json" {
		return "application/problem+json"
	}
	return ct
}

// WebhookUnauthorized is 401 WEBHOOK_UNAUTHORIZED.
func WebhookUnauthorized() *Problem {
	return &Problem{
		Type:   problemType("WEBHOOK_UNAUTHORIZED"),
		Title:  "Webhook unauthorized",
		Status: http.StatusUnauthorized,
		Code:   "WEBHOOK_UNAUTHORIZED",
	}
}

// PayloadTooLarge is 413 PAYLOAD_TOO_LARGE.
func PayloadTooLarge() *Problem {
	return &Problem{
		Type:   problemType("PAYLOAD_TOO_LARGE"),
		Title:  "Payload too large",
		Status: http.StatusRequestEntityTooLarge,
		Code:   "PAYLOAD_TOO_LARGE",
	}
}

// UnsupportedMediaType is 415 UNSUPPORTED_MEDIA_TYPE.
func UnsupportedMediaType() *Problem {
	return &Problem{
		Type:   problemType("UNSUPPORTED_MEDIA_TYPE"),
		Title:  "Unsupported media type",
		Status: http.StatusUnsupportedMediaType,
		Code:   "UNSUPPORTED_MEDIA_TYPE",
	}
}

// ServiceUnavailable is 503 SERVICE_UNAVAILABLE.
func ServiceUnavailable(detail string) *Problem {
	return &Problem{
		Type:   problemType("SERVICE_UNAVAILABLE"),
		Title:  "Service unavailable",
		Status: http.StatusServiceUnavailable,
		Code:   "SERVICE_UNAVAILABLE",
		Detail: detail,
	}
}

// Field builds one validation error row.
func Field(location, code, message string) Error {
	return Error{Location: location, Code: code, Message: message}
}

// InvalidCursor is query.cursor validation.
func InvalidCursor() *Problem {
	return ValidationFailed([]Error{
		Field("query.cursor", "VALIDATION_FAILED", "invalid cursor"),
	})
}

// LimitOutOfRange is query.limit validation.
func LimitOutOfRange() *Problem {
	return ValidationFailed([]Error{
		Field("query.limit", "VALIDATION_FAILED", "must be between 1 and 100"),
	})
}

// Wrap formats repository failures for clients when appropriate.
func Wrap(err error) error {
	if err == nil {
		return nil
	}
	return fmt.Errorf("%w", err)
}
