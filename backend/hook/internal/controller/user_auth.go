package controller

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/apiproblem"
	"github.com/rayan-ouer/Area/backend/serviceauth"
)

// UserAuthenticator resolves the current user id from a Bearer access token.
type UserAuthenticator interface {
	UserID(ctx context.Context, authorization string) (uuid.UUID, error)
}

// JWTUserAuth verifies auth-service user JWTs (audience area-api, sub is a user UUID).
type JWTUserAuth struct {
	Verifier *serviceauth.Verifier
}

// UserID implements UserAuthenticator.
func (a *JWTUserAuth) UserID(ctx context.Context, authorization string) (uuid.UUID, error) {
	claims, err := a.Verifier.Verify(ctx, authorization)
	if err != nil {
		return uuid.Nil, err
	}
	if strings.HasPrefix(claims.Subject, "svc:") {
		return uuid.Nil, serviceauth.ErrInvalidToken
	}
	id, err := uuid.Parse(claims.Subject)
	if err != nil {
		return uuid.Nil, serviceauth.ErrInvalidToken
	}
	return id, nil
}

func requireUser(ctx context.Context, auth UserAuthenticator, authorization string) (uuid.UUID, error) {
	if authorization == "" {
		return uuid.Nil, apiproblem.Unauthorized()
	}
	id, err := auth.UserID(ctx, authorization)
	if err != nil {
		if errors.Is(err, serviceauth.ErrUnavailable) {
			return uuid.Nil, apiproblem.ServiceUnavailable("JWKS unavailable")
		}
		return uuid.Nil, apiproblem.Unauthorized()
	}
	return id, nil
}
