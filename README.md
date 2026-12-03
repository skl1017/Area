# AREA

Suite d'automatisation inspirée d'IFTTT / Zapier : un serveur d'application en micro-services, un client web et un client Android. L'architecture est décrite dans [`doc/ARCHITECTURE.md`](doc/ARCHITECTURE.md) et les décisions dans [`doc/adr/`](doc/adr/).

## Arborescence

| Dossier | Contenu | Stack |
|---|---|---|
| `backend/authentification` | comptes, login, JWT, JWKS | TypeScript, Hono, jose, Drizzle |
| `backend/connector` | OAuth2 vers les services tiers | Rust, axum, tower, sqlx |
| `backend/workflow` | CRUD des workflows, catalogue | Ruby, Rails |
| `backend/run` | historique des runs, SSE | Python, FastAPI, SQLAlchemy |
| `backend/hook` | polling, webhooks, déduplication | Go, pgx |
| `backend/worker` | exécution des nodes | Go |
| `backend/shared-node` | `area-nodes` : seule implémentation des nodes | Go |
| `frontend/web` | client web | React, Vite, TypeScript |
| `frontend/mobile` | client Android | Kotlin Multiplatform (M3) |

Chaque service a son `Dockerfile` et expose `/health/live` et `/health/ready`.

## Lint et format

Aucune toolchain locale n'est nécessaire : tout tourne dans Docker.

```sh
make lint          # tous les langages (c'est aussi ce que lance la CI)
make lint-go       # ou lint-ts, lint-rust, lint-python, lint-ruby, lint-web
make fmt           # reformate les fichiers en place
```

| Langage | Linter | Formatter |
|---|---|---|
| Go | golangci-lint v2 | gofmt, goimports (via golangci-lint) |
| TypeScript | oxlint, tsc | Prettier |
| Rust | clippy (`-D warnings`) | rustfmt |
| Python | ruff | ruff format |
| Ruby | RuboCop (rails-omakase) | RuboCop |
