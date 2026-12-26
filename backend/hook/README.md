# hook-service

Plans polling triggers, consumes lifecycle events from workflow-service, and relays jobs through a transactional outbox.

## Layout

| Layer | Package | Role |
|-------|---------|------|
| Entrypoints | `internal/controller` | AMQP event consumer, scheduler and outbox loops, HTTP health and `/api/v1/webhooks` |
| Application | `internal/service` | Lifecycle, polling schedule, outbox relay orchestration |
| Domain | `internal/domain` | Subscription rules and activation parsing (no I/O) |
| Persistence | `internal/repository` | PostgreSQL access and `Transactor` |
| Infrastructure | `internal/db`, `internal/rabbit`, `internal/messaging` | Pool, migrations, AMQP, envelope types |

`cmd/hook/main.go` builds repositories and passes them into controller constructors; each controller constructs its service.

## Environment

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `DATABASE_URL` | yes | — | PostgreSQL URL for `hook_db` |
| `AMQP_URL` | yes | — | RabbitMQ connection URL |
| `PORT` | no | `8080` | HTTP port (`/health/live`, `/health/ready`, OpenAPI on `/openapi.json`, UI on `/docs`) |
| `HOOK_DEFAULT_POLL_INTERVAL_SEC` | no | `60` | Poll interval when the trigger has no `pollIntervalSec` |
| `HOOK_ENCRYPTION_KEY` | yes | dev default in Compose | Base64-encoded 32-byte AES key for webhook HMAC secrets at rest (`openssl rand -base64 32`). Must differ per environment and from `CONNECTOR_ENCRYPTION_KEY`. |
| `JWKS_URL` | yes | — | Auth-service JWKS (`http://auth:8080/.well-known/jwks.json` in Compose). |
| `JWT_ISSUER` | yes | `http://localhost` in Compose | Exact `iss` claim of user access tokens; also used as the gateway origin in `hookUrl` unless `GATEWAY_PUBLIC_URL` is set. |
| `JWT_AUDIENCE` | yes | `area-api` | Expected JWT audience for `/api/v1/webhooks`. |
| `GATEWAY_PUBLIC_URL` | no | `JWT_ISSUER` | Public origin providers call (`https://…/hooks/{id}`). |

## Schema

On startup, [Goose](https://github.com/pressly/goose) applies SQL from `internal/db/migrations/` under a PostgreSQL session advisory lock and records versions in `goose_db_version`.

Tables:

- `trigger_subscriptions` — one row per enabled workflow (status `baseline` then `active`)
- `workflow_trigger_guard` — last deactivation version/time per workflow (blocks stale `workflow.activated`)
- `seen_events` — dedup keys `(subscription_id, event_key)`
- `outbox` — pending `trigger.poll` (and later `workflow.run`) messages
- `webhooks` — registered inbound webhooks (`secret_enc` holds the sealed HMAC secret)
- `webhook_samples` — latest received payload per `(webhook_id, event)` for the builder

## RabbitMQ

Declares on startup:

- `area.events` (topic) → `q.hook.events` binds `workflow.activated`, `workflow.deactivated`, `trigger.polled`
- `area.jobs` (direct) → `q.trigger.poll` binds `trigger.poll`

## Manual acceptance (T058)

1. `docker compose up` with workflow enable/disable (#157) merged or on your branch.
2. Create a workflow and `POST /api/v1/workflows/{id}/enable`.
3. In `hook_db`, check `trigger_subscriptions.status = 'baseline'` and an outbox/`q.trigger.poll` message.
4. Publish a test `trigger.polled` on `area.events` (see envelope in `doc/ARCHITECTURE.md`).
5. Subscription becomes `active`, `seen_events` filled, no `workflow.run` in outbox.

## Tests

```bash
export DATABASE_URL=postgres://hook_svc:dev-hook@localhost:5433/hook_db?sslmode=disable
go test ./...
```

Integration tests skip when `DATABASE_URL` is unset.

## Build

```bash
go build -o hook ./cmd/hook
```