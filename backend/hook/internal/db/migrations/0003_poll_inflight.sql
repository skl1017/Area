-- +goose Up
ALTER TABLE trigger_subscriptions
  ADD COLUMN poll_requested_at timestamptz;

ALTER TABLE outbox
  ADD COLUMN expiration_ms bigint;

-- +goose Down
ALTER TABLE outbox DROP COLUMN IF EXISTS expiration_ms;
ALTER TABLE trigger_subscriptions DROP COLUMN IF EXISTS poll_requested_at;
