package controller

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/apiproblem"
	"github.com/rayan-ouer/Area/backend/hook/internal/service"
)

// ReceiveHandler serves POST /hooks/{webhookId} and POST /hooks/{webhookId}/{token}.
type ReceiveHandler struct {
	receive *service.WebhookReceiveService
}

// NewReceiveHandler returns a ReceiveHandler.
func NewReceiveHandler(receive *service.WebhookReceiveService) *ReceiveHandler {
	return &ReceiveHandler{receive: receive}
}

// ServeHTTP implements http.Handler.
func (h *ReceiveHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if h.receive == nil {
		http.NotFound(w, r)
		return
	}
	webhookID, err := uuid.Parse(r.PathValue("webhookId"))
	if err != nil {
		writeProblem(w, apiproblem.NotFound())
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, service.MaxWebhookBodyBytes()+1)
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeProblem(w, apiproblem.PayloadTooLarge())
			return
		}
		writeProblem(w, apiproblem.ServiceUnavailable("read body failed"))
		return
	}

	_, err = h.receive.Receive(r.Context(), service.ReceiveRequest{
		WebhookID:   webhookID,
		ContentType: r.Header.Get("Content-Type"),
		Headers:     r.Header.Clone(),
		RawBody:     raw,
		URLToken:    r.PathValue("token"),
	})
	if err != nil {
		writeProblem(w, err)
		return
	}
	w.WriteHeader(http.StatusOK)
}

func writeProblem(w http.ResponseWriter, err error) {
	var prob *apiproblem.Problem
	if errors.As(err, &prob) {
		writeJSONProblem(w, prob)
		return
	}
	var inUse *apiproblem.WebhookInUse
	if errors.As(err, &inUse) {
		writeJSONProblem(w, inUse)
		return
	}
	http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
}

func writeJSONProblem(w http.ResponseWriter, body any) {
	var status int
	switch p := body.(type) {
	case *apiproblem.Problem:
		status = p.Status
	case *apiproblem.WebhookInUse:
		status = p.Status
	default:
		status = http.StatusInternalServerError
	}
	w.Header().Set("Content-Type", "application/problem+json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
