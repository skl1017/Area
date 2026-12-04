CREATE TABLE oauth_states (
    state_hash BYTEA PRIMARY KEY,
    user_id UUID NOT NULL,
    service_id TEXT NOT NULL,
    client_redirect_uri TEXT NOT NULL,
    verifier_ciphertext BYTEA,
    verifier_nonce BYTEA,
    verifier_wrapped_key BYTEA,
    verifier_key_nonce BYTEA,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (
        (verifier_ciphertext IS NULL AND verifier_nonce IS NULL
            AND verifier_wrapped_key IS NULL AND verifier_key_nonce IS NULL)
        OR
        (verifier_ciphertext IS NOT NULL AND verifier_nonce IS NOT NULL
            AND verifier_wrapped_key IS NOT NULL AND verifier_key_nonce IS NOT NULL)
    )
);

CREATE INDEX oauth_states_expires_at_idx ON oauth_states (expires_at);

CREATE TABLE oauth_connections (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    service_id TEXT NOT NULL,
    encrypted_tokens BYTEA NOT NULL,
    token_nonce BYTEA NOT NULL,
    wrapped_data_key BYTEA NOT NULL,
    data_key_nonce BYTEA NOT NULL,
    scopes TEXT[] NOT NULL DEFAULT '{}',
    expires_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused_auth')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX oauth_connections_user_service_idx ON oauth_connections (user_id, service_id);
