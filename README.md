# AREA

Suite d'automatisation inspirée d'IFTTT / Zapier : un serveur d'application en micro-services, un client web et un client Android. Un utilisateur connecte ses services (GitHub, Discord, Gmail…), puis assemble dans le builder web un workflow : un déclencheur, au plus une condition et des réactions. Le serveur surveille le déclencheur et exécute le workflow seul, sans client ouvert.

## Documentation

| Document | Contenu |
|---|---|
| [`HOWTOCONTRIBUTE.md`](HOWTOCONTRIBUTE.md) | Ajouter une Action, une REAction, un trigger ou un service ; conventions de contribution |
| [`doc/ARCHITECTURE.md`](doc/ARCHITECTURE.md) | Architecture d'ensemble : services, bus, authentification, catalogue |
| [`doc/workflow.md`](doc/workflow.md) | Modèle de workflow, validation, données entre nodes, sémantique des échecs |
| [`doc/persistence.md`](doc/persistence.md) | Bases de chaque service, tables, invariants, rétention |
| [`doc/features.md`](doc/features.md) | Exigences additionnelles choisies et où observer chaque critère |
| [`doc/adr/`](doc/adr/README.md) | Décisions d'architecture, alternatives et révisions |
| [`doc/api/`](doc/api/README.md) | Contrats OpenAPI (HTTP) et AsyncAPI (RabbitMQ) |
| [`doc/spikes/`](doc/spikes/) | Preuves techniques : objectif, résultat, temps passé |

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

- Gateway : <http://localhost> (port 80, `GATEWAY_PORT` pour le changer), aussi sur <http://localhost:8081> (`CLIENT_PORT`) hors `make dev`, où 8081 reste libre pour Vite. Client web sur `/`, API sur `/api/v1/...`, `/hooks/...`, `/.well-known/jwks.json`, `/about.json`.
- `make dev` publie aussi PostgreSQL (`127.0.0.1:5433`, `POSTGRES_PORT` pour le changer) et l'interface RabbitMQ (<http://127.0.0.1:15672>, `area` / `area`). Le 5432 de l'hôte reste libre pour un Postgres local. Depuis un conteneur, l'hôte reste `postgres:5432`.
- Les mots de passe ont des valeurs de développement par défaut. Pour les changer, copier `.env.example` vers `.env`.

Chaque service expose `/health/live` et `/health/ready` sur son port interne. Ces routes ne passent pas par la gateway, pas plus que `/internal/*`.

### Premier parcours

1. Ouvrir <http://localhost>, créer un compte. Le lien de confirmation arrive dans Mailpit (<http://127.0.0.1:8025>) avec `make dev`, ou dans les logs de `auth` sinon (`docker compose logs auth`).
2. Connecter un service dans « Connexions ». Chaque fournisseur OAuth2 demande ses identifiants dans `backend/connector/.env` (voir [`backend/connector/README.md`](backend/connector/README.md)).
3. Créer un workflow dans le builder, l'enregistrer, le tester (bouton « Tester » : réactions simulées), puis l'activer.
4. Suivre ses exécutions : `GET /api/v1/runs` aujourd'hui ; la page web de l'historique est en cours (T066, #181).

### Client Android

Le client mobile (Expo) liste les workflows, les active ou désactive et montre leurs runs ; le builder est web uniquement. Pour le lancer sur un émulateur ou un téléphone : [`frontend/mobile/README.md`](frontend/mobile/README.md). L'adresse du serveur se règle dans l'application. `docker compose up --build` construit aussi l'APK et la sert sur <http://localhost:8081/client.apk> (`make apk` pour ne construire qu'elle). `make dev` ne la construit pas.

## Exploitation

| Besoin | Commande ou endroit |
|---|---|
| État des conteneurs | `make ps` (ou `docker compose ps`) ; chaque service a un healthcheck sur `/health/ready` |
| Logs | `make logs`, ou `docker compose logs -f worker` pour un service. Logs JSON avec `run_id`, `node_id` |
| Capacité d'exécution | `WORKER_REPLICAS` (conteneurs) et `WORKER_PREFETCH` (runs simultanés par conteneur) dans `.env`, ou `docker compose up -d --scale worker=4` |
| Files RabbitMQ, jobs abandonnés | Interface <http://127.0.0.1:15672> (`make dev`) ; les runs abandonnés après 3 retries sont dans `q.dead` |
| Bases de données | `psql -h 127.0.0.1 -p 5433 -U postgres` (`make dev`) ; une base par service : `auth_db`, `connector_db`, `workflow_db`, `hook_db`, `run_db` |
| Migrations | Appliquées par chaque service à son démarrage ; rien à lancer à la main |
| Arrêt | `make down` ; ajouter `-v` à `docker compose down` pour effacer aussi les données |

Toute la configuration passe par l'environnement : [`.env.example`](.env.example) liste les variables, avec des valeurs de développement par défaut. Hors développement, remplacer **au minimum** les mots de passe PostgreSQL et RabbitMQ, `CONNECTOR_ENCRYPTION_KEY` (clé maître des jetons OAuth2, 32 octets en base64) et les secrets des clients OAuth2 / OIDC.

## API publique

Tout passe par la gateway (`http://localhost`). Les routes `/internal/*` et `/health/*` ne sont jamais exposées.

| Préfixe | Service | Rôle |
|---|---|---|
| `/api/v1/auth`, `/.well-known/jwks.json` | auth | Inscription, confirmation d'e-mail, login local et OIDC (Google, Microsoft), refresh, logout, clés publiques |
| `/api/v1/connections` | connector | Connexions OAuth2 de l'utilisateur aux services tiers |
| `/api/v1/workflows` | workflow | CRUD, activation, désactivation, run de test |
| `/api/v1/catalog`, `/about.json` | workflow | Services, Actions et REActions disponibles, avec leurs paramètres et libellés FR / EN |
| `/api/v1/runs` | run | Historique des runs, détail par node, suivi en direct (SSE) |
| `/hooks` | hook | Webhooks des fournisseurs (à venir, T130) |

- **Authentification** : `Authorization: Bearer <access token>`, obtenu par `POST /api/v1/auth/login` (15 min, renouvelable par `POST /api/v1/auth/refresh`).
- **Erreurs** : toujours `application/problem+json` (RFC 9457), avec un `code` stable que les clients traduisent.
- **Catalogue** : `GET /about.json` (format du sujet) et `GET /api/v1/catalog` (complet, avec ETag) sont générés depuis le code des nodes ; aucun client ne code en dur la liste des services.
- **Contrat** : les specs OpenAPI 3.1 de [`doc/api/v0/`](doc/api/v0/) font foi ; la liste complète des routes et les conventions sont dans [`doc/api/README.md`](doc/api/README.md). Chaque service sert sa spec sur son port interne ; l'interface agrégée sur `/api/docs` et le test de contrat en CI sont à venir (T170, #175).

```sh
curl -s http://localhost/about.json
TOKEN=$(curl -s http://localhost/api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"me@example.com","password":"…"}' | jq -r .accessToken)
curl -s http://localhost/api/v1/workflows -H "Authorization: Bearer $TOKEN"
```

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

## Tests

```sh
make test-go       # shared-node, serviceauth, hook, worker
make test-python   # run-service, sur un PostgreSQL jetable
make test-rust     # connector-service
cd backend/authentification && npm test   # auth-service
cd frontend && npm test   # clients et @area/shared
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
