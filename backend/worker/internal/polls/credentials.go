package polls

import (
	"context"
	"errors"
	"fmt"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/worker/internal/connector"
)

// TokenSource fetches a delegated provider token for one user connection.
type TokenSource interface {
	AccessToken(ctx context.Context, connectionID, userID string) (connector.AccessToken, error)
	// RenewAccessToken replaces a token the provider refused.
	RenewAccessToken(ctx context.Context, connectionID, userID, rejected string) (connector.AccessToken, error)
}

type connectionCredentials struct {
	src    TokenSource
	connID string
	userID string
}

func (c connectionCredentials) AccessToken(ctx context.Context) (string, error) {
	return result(c.src.AccessToken(ctx, c.connID, c.userID))
}

// Renew implements authretry.Renewer.
func (c connectionCredentials) Renew(ctx context.Context, rejected string) (string, error) {
	return result(c.src.RenewAccessToken(ctx, c.connID, c.userID, rejected))
}

func result(tok connector.AccessToken, err error) (string, error) {
	if err != nil {
		switch {
		case errors.Is(err, connector.ErrReauthRequired):
			return "", sharednode.NewError("AUTH_REQUIRED", "connection must be authorized again", false)
		case errors.Is(err, connector.ErrNotFound):
			return "", sharednode.NewError("NOT_FOUND", "connection not found", false)
		}
		return "", err
	}
	if tok.AccessToken == "" {
		return "", fmt.Errorf("connector: empty access token")
	}
	return tok.AccessToken, nil
}
