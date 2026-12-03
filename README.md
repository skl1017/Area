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
| `backend/postgres` | script d'init : une base et un utilisateur par service | |
| `frontend/web` | client web | React, Vite, TypeScript |
| `frontend/mobile` | client Android | Kotlin Multiplatform (M3) |
| `gateway` | configuration Traefik | |

Chaque service a son `Dockerfile` et son `docker-compose.yml`, inclus par le `docker-compose.yml` racine.

## Lancer la stack

Prérequis : Docker et Docker Compose v2.20 ou plus.

```sh
docker compose up --build        # ou : make up (attend que tout soit healthy)
```

- Gateway : <http://localhost:8080> (`/api/v1/...`, `/hooks/...`, `/.well-known/jwks.json`, `/about.json`).
- `make dev` publie aussi PostgreSQL (`127.0.0.1:5432`) et l'interface RabbitMQ (<http://127.0.0.1:15672>, `area` / `area`).
- Les mots de passe ont des valeurs de développement par défaut. Pour les changer, copier `.env.example` vers `.env`.

Chaque service expose `/health/live` et `/health/ready` sur son port interne. Ces routes ne passent pas par la gateway, pas plus que `/internal/*`.

## Lint et format

Aucune toolchain locale n'est nécessaire : tout tourne dans Docker.

```sh
make lint          # tous les langages (la CI lance les mêmes cibles)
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

## Tests

Comme le lint, les tests tournent dans Docker (stage `test` de chaque Dockerfile, `golang` pour Go).

```sh
make test          # tous les langages
make test-go       # ou test-ts, test-rust, test-python, test-ruby, test-web
```

| Service | Runner | Emplacement des tests |
|---|---|---|
| `hook`, `worker`, `shared-node` | `go test` | `*_test.go` à côté du code |
| `authentification` | vitest | `src/**/*.test.ts` |
| `connector` | `cargo test` | modules `#[cfg(test)]` |
| `run` | pytest | `tests/` |
| `workflow` | minitest (`bin/rails test`) | `test/` |
| `frontend/web` | vitest | `src/**/*.test.ts(x)` |

## CI

`.github/workflows/ci.yml` tourne sur chaque PR et sur chaque push sur `main` :

- `service` (un job par service) : lint et format, tests, puis build de l'image ;
- `compose` : lance toute la stack avec ces images et attend que chaque conteneur soit healthy ;
- `web` : lint, tests et build du client web ;
- `CI OK` : échoue si un des jobs précédents a échoué ou a été annulé.

Le ruleset « Guard Main » exige le check `CI OK` : une PR rouge n'est pas mergeable. C'est le seul check requis, donc ajouter un service ou un job ne demande pas de toucher au ruleset.
