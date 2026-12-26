-- +goose Up
CREATE TABLE webhooks (
  id               uuid PRIMARY KEY,
  user_id          uuid NOT NULL,
  name             text NOT NULL,
  source           text NOT NULL,
  secret_enc       bytea,
  created_at       timestamptz NOT NULL DEFAULT now(),
  last_received_at timestamptz
);

CREATE INDEX webhooks_user_id ON webhooks (user_id);

CREATE TABLE webhook_samples (
  webhook_id   uuid NOT NULL REFERENCES webhooks (id) ON DELETE CASCADE,
  event        text NOT NULL,
  body         jsonb NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (webhook_id, event)
);

-- +goose Down
DROP TABLE IF EXISTS webhook_samples;
DROP TABLE IF EXISTS webhooks;