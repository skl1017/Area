# hook-service

Plans polling triggers, consumes lifecycle events from workflow-service, and relays jobs through a transactional outbox.

## Layout

| Layer | Package | Role |
|-------|---------|------|
| Entrypoints | `internal/controller` | AMQP event consumer, scheduler and outbox loops, HTTP health, `/api/v1/webhooks` and `POST /hooks/{webhookId}` |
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
- `area.jobs` (direct) → `q.trigger.poll` binds `trigger.poll`, `q.trigger.webhook` binds `trigger.webhook`

## Inbound webhooks

GitHub and Linear call `POST /hooks/{webhookId}` on the public gateway (JSON body, max 1 MiB). hook-service verifies HMAC per `webhook.source` (`github`, `linear` in `internal/webhooksource/`) **before** writing samples or outbox rows. A `custom` webhook is a catch-hook: the owner receives `hookUrl` with a secret path token and callers `POST /hooks/{webhookId}/{token}` with no HMAC. GitHub `ping` returns 200 with no side effects.

Active subscriptions with `mode = webhook` and `trigger_type = webhook.received` referencing that `webhookId` receive one `trigger.webhook` job each. The Worker parses JSON only; deduplication uses `X-Area-Delivery` as `event_key`.

User-facing CRUD and samples: `/api/v1/webhooks` (JWT user, audience `area-api`). Contract: `doc/api/v0/hook.openapi.yaml`, ADR 0011.

### Manual acceptance (T130)

Rebuild **`gateway`**, **`hook`** and **`worker`** after pulling (`docker compose up -d --build gateway hook worker`). The gateway image embeds `gateway/dynamic.yml` ; without a rebuild, `/api/v1/webhooks` may hit the web client instead of hook-service.

1. Confirm `GET /api/v1/catalog` lists `webhook.received` and `GET /api/v1/webhooks` without a Bearer token returns **401** (not nginx **404**).
2. `POST /api/v1/webhooks` with a secret, copy `hookUrl` into GitHub (or Linear) with the same secret. For `custom`, omit `secret` and `POST` JSON to the returned `hookUrl` (`/hooks/{id}/{token}`).
3. Trigger a real event; `GET /api/v1/webhooks/{id}/samples` shows the payload; enable a workflow with `webhook.received` → a run appears in `GET /api/v1/runs`.
4. Repeat `POST /hooks/{id}` without a valid signature (or with a wrong custom token) → **401** (`WEBHOOK_UNAUTHORIZED`), no new outbox row.

**Staging** (`https://area-staging.valty.dev`) : repeat the same checks after merging to `staging` and a green deploy. As of Dec 2026 the staging catalog still has no `webhook` service and `/api/v1/webhooks` is not routed through the gateway — deploy T130 before the live GitHub webhook test from the plan.

Locally after `docker compose up -d --build gateway hook worker` : `webhook.received` appears in `/api/v1/catalog`; `POST /hooks/{unknown}` → **404**; signed vs unsigned intake is covered by `TestReceiveWebhookHTTP` and `webhooksource` tests (`make test-go`, `make lint-go GO_MODULES=hook`).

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