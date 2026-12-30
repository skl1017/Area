package controller

import (
	"context"
	"errors"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/apiproblem"
	"github.com/rayan-ouer/Area/backend/hook/internal/service"
)

func registerWebhookRoutes(api huma.API, auth UserAuthenticator, webhooks *service.WebhookService) {
	huma.Register(api, huma.Operation{
		OperationID: "listWebhooks",
		Method:      http.MethodGet,
		Path:        "/api/v1/webhooks",
		Summary:     "List the current user's webhooks",
		Tags:        []string{"webhooks"},
		Security:    bearerSecurity(),
	}, func(ctx context.Context, in *listWebhooksInput) (*listWebhooksOutput, error) {
		userID, err := requireUser(ctx, auth, in.Authorization)
		if err != nil {
			return nil, mapWebhookError(err)
		}
		limit := 20
		if in.Limit != 0 {
			limit = in.Limit
		}
		page, err := webhooks.List(ctx, userID, limit, in.Cursor)
		if err != nil {
			return nil, mapWebhookError(err)
		}
		return &listWebhooksOutput{Body: page}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID:   "createWebhook",
		Method:        http.MethodPost,
		Path:          "/api/v1/webhooks",
		Summary:       "Create a webhook",
		Tags:          []string{"webhooks"},
		Security:      bearerSecurity(),
		DefaultStatus: http.StatusCreated,
	}, func(ctx context.Context, in *createWebhookInput) (*createWebhookOutput, error) {
		userID, err := requireUser(ctx, auth, in.Authorization)
		if err != nil {
			return nil, mapWebhookError(err)
		}
		view, err := webhooks.Create(ctx, userID, in.Body)
		if err != nil {
			return nil, mapWebhookError(err)
		}
		return &createWebhookOutput{Body: view}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "updateWebhook",
		Method:      http.MethodPatch,
		Path:        "/api/v1/webhooks/{webhookId}",
		Summary:     "Update name and/or signing secret",
		Tags:        []string{"webhooks"},
		Security:    bearerSecurity(),
	}, func(ctx context.Context, in *updateWebhookInput) (*updateWebhookOutput, error) {
		userID, err := requireUser(ctx, auth, in.Authorization)
		if err != nil {
			return nil, mapWebhookError(err)
		}
		view, err := webhooks.Update(ctx, userID, in.WebhookID, in.Body)
		if err != nil {
			return nil, mapWebhookError(err)
		}
		return &updateWebhookOutput{Body: view}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID:   "deleteWebhook",
		Method:        http.MethodDelete,
		Path:          "/api/v1/webhooks/{webhookId}",
		Summary:       "Delete a webhook",
		Tags:          []string{"webhooks"},
		Security:      bearerSecurity(),
		DefaultStatus: http.StatusNoContent,
	}, func(ctx context.Context, in *deleteWebhookInput) (*struct{}, error) {
		userID, err := requireUser(ctx, auth, in.Authorization)
		if err != nil {
			return nil, mapWebhookError(err)
		}
		if err := webhooks.Delete(ctx, userID, in.WebhookID); err != nil {
			return nil, mapWebhookError(err)
		}
		return nil, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "rotateWebhookToken",
		Method:      http.MethodPost,
		Path:        "/api/v1/webhooks/{webhookId}/rotate-token",
		Summary:     "Rotate the URL token of a custom webhook",
		Tags:        []string{"webhooks"},
		Security:    bearerSecurity(),
	}, func(ctx context.Context, in *rotateWebhookTokenInput) (*rotateWebhookTokenOutput, error) {
		userID, err := requireUser(ctx, auth, in.Authorization)
		if err != nil {
			return nil, mapWebhookError(err)
		}
		view, err := webhooks.RotateToken(ctx, userID, in.WebhookID)
		if err != nil {
			return nil, mapWebhookError(err)
		}
		return &rotateWebhookTokenOutput{Body: view}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "listWebhookSamples",
		Method:      http.MethodGet,
		Path:        "/api/v1/webhooks/{webhookId}/samples",
		Summary:     "Last received payload per event type",
		Tags:        []string{"webhooks"},
		Security:    bearerSecurity(),
	}, func(ctx context.Context, in *listSamplesInput) (*listSamplesOutput, error) {
		userID, err := requireUser(ctx, auth, in.Authorization)
		if err != nil {
			return nil, mapWebhookError(err)
		}
		list, err := webhooks.ListSamples(ctx, userID, in.WebhookID)
		if err != nil {
			return nil, mapWebhookError(err)
		}
		return &listSamplesOutput{Body: list}, nil
	})
}

func bearerSecurity() []map[string][]string {
	return []map[string][]string{{"bearerAuth": {}}}
}

func mapWebhookError(err error) error {
	var prob *apiproblem.Problem
	if errors.As(err, &prob) {
		return prob
	}
	var inUse *apiproblem.WebhookInUse
	if errors.As(err, &inUse) {
		return inUse
	}
	return err
}

type listWebhooksInput struct {
	Authorization string `header:"Authorization" doc:"Bearer access token"`
	Limit         int    `query:"limit" minimum:"1" maximum:"100" default:"20"`
	Cursor        string `query:"cursor" maxLength:"256"`
}

type listWebhooksOutput struct {
	Body service.WebhookPage
}

type createWebhookInput struct {
	Authorization string `header:"Authorization" doc:"Bearer access token"`
	Body          service.CreateInput
}

type createWebhookOutput struct {
	Body service.WebhookView
}

type updateWebhookInput struct {
	Authorization string    `header:"Authorization" doc:"Bearer access token"`
	WebhookID     uuid.UUID `path:"webhookId" format:"uuid"`
	Body          service.UpdateInput
}

type updateWebhookOutput struct {
	Body service.WebhookView
}

type deleteWebhookInput struct {
	Authorization string    `header:"Authorization" doc:"Bearer access token"`
	WebhookID     uuid.UUID `path:"webhookId" format:"uuid"`
}

type rotateWebhookTokenInput struct {
	Authorization string    `header:"Authorization" doc:"Bearer access token"`
	WebhookID     uuid.UUID `path:"webhookId" format:"uuid"`
}

type rotateWebhookTokenOutput struct {
	Body service.WebhookView
}

type listSamplesInput struct {
	Authorization string    `header:"Authorization" doc:"Bearer access token"`
	WebhookID     uuid.UUID `path:"webhookId" format:"uuid"`
}

type listSamplesOutput struct {
	Body service.WebhookSampleList
}
