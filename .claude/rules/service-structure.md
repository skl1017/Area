---
paths:
  - "backend/**"
---

# Structure d'un service back-end

## Principe

1. **Un singleton, un fichier** : client / ORM de base de données, connexion RabbitMQ, config / env, logger sont déclarés chacun dans leur propre fichier, une seule fois par service.
2. **Les routes sont dans des fichiers séparés** dès que la stack le permet, un fichier par domaine.
3. **Le point d'entrée ne fait que câbler** : lire la config, monter les routes, démarrer, arrêt propre (graceful shutdown).

Pourquoi : lisibilité, un seul endroit par ressource partagée, point d'entrée lisible d'un coup d'œil.

## Par stack

| Service | Singletons | Routes | Point d'entrée |
|---|---|---|---|
| `authentification` (TS / Hono / drizzle) | `src/lib/<nom>.ts` : `lib/drizzle.ts` exporte `db` et le client postgres, `lib/env.ts`, `lib/logger.ts` | `src/routes/<nom>.ts`, chacun exporte un `new Hono()` | `src/index.ts` : `app.route()` + `serve` |
| `connector` (Rust / axum / SeaORM) | un module par ressource : `src/db/` (`mod.rs` la connexion SeaORM, sqlx ne sert qu'aux migrations ; `entities/` les tables ; `repo/` toutes les requêtes, un fichier par dépôt, chaque dépôt empruntant la connexion partagée), `src/config.rs`, `src/state.rs` (`AppState`) | `src/routes/<nom>.rs` avec `pub fn router() -> Router<AppState>` | `main.rs` : `.merge()` / `.nest()` puis `serve` |
| `run` (Python / FastAPI / SQLAlchemy) | `app/<nom>.py` : `app/db.py`, `app/rabbitmq.py` ; `app/settings.py` est déjà conforme | `app/routes/<nom>.py` avec un `APIRouter` | `app/main.py` : `app.include_router()` + `lifespan` |
| `hook`, `worker` (Go) | un package par ressource sous `internal/` : `internal/rabbit`, `internal/broker`, `internal/db` | un package par domaine sous `internal/` (`internal/health` existe déjà) | `cmd/<service>/main.go` : câblage uniquement |
| `workflow` (Rails) | `config/initializers/<nom>.rb` ou `app/services/<nom>.rb` (`rabbitmq.rb` est déjà conforme) | convention Rails : un contrôleur par ressource ; `config/routes.rb` reste le point de déclaration, à découper avec `draw(:nom)` vers `config/routes/<nom>.rb` s'il grossit | `config/routes.rb`, initializers |

## À faire / à éviter

- Faire : exporter la ressource depuis son fichier et l'importer partout ailleurs (jamais de seconde instance).
- Faire : un fichier de routes par domaine (`health`, `workflows`, `runs`…), pas un fichier par endpoint.
- Faire : traiter les health checks comme les autres routes (`routes/health.ts`, `routes/health.rs`, `routes/health.py`).
- Faire : appliquer ce découpage dès le premier commit d'un nouveau service.
- Éviter : instancier un client ou un pool dans un handler ou dans le point d'entrée.
- Éviter : un second singleton pour la même ressource (deux pools, deux connexions RabbitMQ).
- Éviter : déclarer routes, client de base et serveur dans un seul fichier.
