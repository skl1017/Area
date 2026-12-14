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
| `frontend/shared` | logique commune aux deux clients (`@area/shared`) : client API, requêtes, session, i18n | TypeScript |
| `frontend/web` | client web ([README](frontend/web/README.md)) | React, Vite, TypeScript, TanStack |
| `frontend/mobile` | client Android ([README](frontend/mobile/README.md)) | Expo (React Native, TypeScript) |
| `gateway` | configuration Traefik | |

Chaque service a son `Dockerfile` et son `docker-compose.yml`, inclus par le `docker-compose.yml` racine.

## Lancer la stack

Prérequis : Docker et Docker Compose v2.20 ou plus.

```sh
docker compose up --build        # ou : make up (attend que tout soit healthy)
```

- Gateway : <http://localhost> (port 80, `GATEWAY_PORT` pour le changer). Client web sur `/`, API sur `/api/v1/...`, `/hooks/...`, `/.well-known/jwks.json`, `/about.json`.
- `make dev` publie aussi PostgreSQL (`127.0.0.1:5433`, `POSTGRES_PORT` pour le changer) et l'interface RabbitMQ (<http://127.0.0.1:15672>, `area` / `area`). Le 5432 de l'hôte reste libre pour un Postgres local. Depuis un conteneur, l'hôte reste `postgres:5432`.
- Les mots de passe ont des valeurs de développement par défaut. Pour les changer, copier `.env.example` vers `.env`.

Chaque service expose `/health/live` et `/health/ready` sur son port interne. Ces routes ne passent pas par la gateway, pas plus que `/internal/*`.

## Déploiement

La stack est déployée sur Dokploy ([ADR 0009](doc/adr/0009-continuous-deployment-dokploy.md)) une fois la CI verte :

| Environnement | Branche | URL |
|---|---|---|
| production | `main` | <https://area.valty.dev> |
| staging | `staging` | <https://area-staging.valty.dev> |

Pour tester sa branche sur le staging avant de merger, on prévient dans le chat (ADR 0003), puis :

```sh
git push --force-with-lease origin <ma-branche>:staging
```

## Lint et format

Aucune toolchain locale n'est nécessaire : tout tourne dans Docker.

```sh
make lint          # tous les langages (c'est aussi ce que lance la CI)
make lint-go       # ou lint-ts, lint-rust, lint-python, lint-ruby, lint-web (shared, web, mobile)
make fmt           # reformate les fichiers en place
```

| Langage | Linter | Formatter |
|---|---|---|
| Go | golangci-lint v2 | gofmt, goimports (via golangci-lint) |
| TypeScript (auth) | oxlint, tsc | Prettier |
| TypeScript (clients) | Biome | Biome |
| Rust | clippy (`-D warnings`) | rustfmt |
| Python | ruff | ruff format |
| Ruby | RuboCop (rails-omakase) | RuboCop |
