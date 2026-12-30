# Modèle de persistance et structures de données

Ce document décrit les données que le produit stocke, où, et ce qui garantit leur cohérence. Le choix de PostgreSQL et la comparaison avec les alternatives sont dans l'[ADR 0008](adr/0008-persistence-postgresql.md) et le rapport [`tech-choices/persistence.md`](tech-choices/persistence.md).

## Principes

- **Une base par service.** Une seule instance PostgreSQL 17, avec une base et un utilisateur SQL par service (`auth_db`, `connector_db`, `workflow_db`, `hook_db`, `run_db`). Chaque utilisateur n'a le droit de se connecter qu'à sa base (`backend/postgres/init`). Aucun service ne lit la base d'un autre : il passe par une API ou un événement.
- **Le Worker n'a pas de base.** Il est sans état : il reçoit tout ce qu'il lui faut dans ses messages, et lit le reste par HTTP interne (versions de workflow, jetons d'accès).
- **Colonnes typées pour ce qu'on filtre ou contraint, JSONB pour ce qu'on stocke en bloc** (définitions de workflow, items d'un run, catalogue).
- **Les invariants vivent en base** quand c'est possible : clés uniques, `CHECK`, trigger. Le code n'est pas la seule barrière.
- **Migrations versionnées, appliquées au démarrage** de chaque service.

| Service | Outil de migration | Dossier |
|---|---|---|
| auth | Drizzle | `backend/authentification/drizzle/` |
| connector | sqlx | `backend/connector/migrations/` |
| workflow | Active Record | `backend/workflow/db/migrate/` (état courant : `db/schema.rb`) |
| hook | Goose (verrou advisory) | `backend/hook/internal/db/migrations/` |
| run | Alembic | `backend/run/app/migrations/versions/` |

Les identifiants sont des UUIDv7 (triables dans le temps), sauf les tables internes de hook-service (entiers auto-incrémentés).

## Vue d'ensemble

```mermaid
erDiagram
  %% auth_db
  users ||--o{ accounts : "moyens de connexion"
  users ||--o{ refresh_tokens : ""
  users ||--o{ email_verification_tokens : ""
  users ||--o{ oidc_authorization_codes : ""
  %% workflow_db
  workflows ||--|{ workflow_versions : "versions immuables"
  workflow_versions }o--|| catalog_snapshots : "catalog_hash"
  %% hook_db
  trigger_subscriptions ||--o{ seen_events : "déduplication"
  %% run_db
  runs ||--|{ run_steps : "un step par node"
```

Les liens entre bases (un `user_id` dans `workflows`, un `workflow_id` dans `runs`…) ne sont **pas** des clés étrangères : ce sont des identifiants transmis par jeton ou par événement. La suppression d'un compte devra donc être propagée par un événement `user.deleted` (T112, #183, en cours).

## auth_db (auth-service)

| Table | Rôle | Contraintes notables |
|---|---|---|
| `users` | Un compte : e-mail, date de vérification, langue (`fr`, `en`), rôle (`user`, `admin`). | E-mail unique sans tenir compte de la casse (`lower(email)`). |
| `accounts` | Un moyen de connexion d'un compte : `local` (mot de passe Argon2id), `google`, `microsoft`. | Un seul compte par fournisseur et par utilisateur ; `(provider, provider_account_id)` unique ; un `CHECK` impose le hash pour `local` et l'identifiant du fournisseur sinon. |
| `refresh_tokens` | Jetons de rafraîchissement, stockés hachés. `family_id` relie les rotations successives. | Hash unique. Réutiliser un jeton déjà tourné permet de révoquer toute sa famille. |
| `email_verification_tokens` | Liens de confirmation d'e-mail (hachés, usage unique, expiration). | |
| `oidc_login_requests` | État d'un login OIDC en cours : `state`, `nonce`, vérificateur PKCE, redirection du client. | Purgé à l'expiration. |
| `oidc_authorization_codes` | Code AREA à usage unique, échangé par le client contre ses jetons après un login OIDC. | Haché, PKCE du client. |
| `service_clients` | Clients `client_credentials` des services (Worker…) : hash du secret, scopes et audiences permis. | |

Aucune clé privée n'est en base : les clés de signature EdDSA sont montées dans le conteneur, et le JWKS est calculé au démarrage.

## connector_db (connector-service)

| Table | Rôle | Contraintes notables |
|---|---|---|
| `oauth_connections` | La connexion d'un utilisateur à un service tiers : jetons chiffrés, scopes, expiration, statut (`active`, `paused_auth`), libellé du compte (ex. login GitHub). | Une connexion par `(user_id, service_id)` : se reconnecter met à jour la ligne. |
| `oauth_states` | Flux OAuth2 en cours : hash du `state`, vérificateur PKCE chiffré, hash du nonce de navigateur (anti-CSRF), redirection. | Tout ou rien sur les colonnes chiffrées (`CHECK`) ; purge à l'expiration. |

**Chiffrement des jetons.** Les jetons d'accès et de rafraîchissement ne sont jamais stockés en clair. Chaque enregistrement est chiffré en AES-256-GCM avec sa propre clé de données (`encrypted_tokens`, `token_nonce`), elle-même chiffrée par une clé maître (`wrapped_data_key`, `data_key_nonce`). La clé maître vient de l'environnement (`CONNECTOR_ENCRYPTION_KEY`), jamais de la base : une copie de la base seule ne donne aucun jeton.

## workflow_db (workflow-service)

| Table | Rôle | Contraintes notables |
|---|---|---|
| `workflows` | En-tête d'un workflow : propriétaire, nom (80 caractères max), version active, `enabled`, `status` (`ready`, `needs_update`), suppression logique (`deleted_at`). | Index de pagination `(user_id, updated_at desc, id desc)` sur les lignes non supprimées. |
| `workflow_versions` | Une version : `definition` (JSONB, voir [`workflow.md`](workflow.md)) et `catalog_hash` du catalogue qui l'a validée. | Clé `(workflow_id, version)`. **Immuable** : le modèle refuse toute mise à jour d'une ligne existante (`readonly?`). |
| `catalog_snapshots` | Chaque catalogue annoncé par le Worker : JSON du catalogue, traductions, date d'annonce. | Clé `catalog_hash` ; le plus récemment annoncé est celui servi. |
| `outbox` | Messages à publier (`workflow.activated`, `workflow.deactivated`, `workflow.run` de test). | Index partiel sur les messages non envoyés. |

Enregistrer une version se fait dans une transaction qui verrouille le catalogue courant : la version est validée contre exactement le catalogue dont elle stocke le hash.

## hook_db (hook-service)

| Table | Rôle | Contraintes notables |
|---|---|---|
| `trigger_subscriptions` | Un trigger à surveiller par workflow actif : type, config, connexion, `mode` (`poll`, `webhook`), intervalle, prochaine échéance, curseur, statut (`baseline`, `active`, `paused_auth`), poll en cours (`poll_requested_at`). | Une souscription par workflow ; index `(status, next_poll_at)` pour le scheduler (`mode = poll` uniquement). |
| `webhooks` | URL entrante créée par l'utilisateur : nom, `source` (`github`, `linear`, `custom`), secret HMAC chiffré (`secret_enc`), horodatages. | Le secret n'est jamais renvoyé par l'API (`hasSecret`). Suppression refusée (409) si un workflow actif référence ce webhook. |
| `webhook_samples` | Dernier corps JSON reçu par couple `(webhook_id, event)`. | Alimente le builder via `GET /api/v1/webhooks/{id}/samples` ; supprimé avec le webhook. |
| `seen_events` | Clés des événements déjà vus. | **Clé primaire `(subscription_id, event_key)`** : c'est elle qui empêche de traiter deux fois le même événement. |
| `workflow_trigger_guard` | Dernière désactivation connue par workflow. | Ignore un `workflow.activated` arrivé en retard après un `deactivated` plus récent. |
| `outbox` | `trigger.poll`, `trigger.webhook`, `workflow.run` et `run.queued` à publier ; `expiration_ms` donne une durée de vie à un `trigger.poll`. | Index partiel sur les messages non envoyés. |

Le **curseur** est une chaîne opaque, propre à chaque trigger (pour GitHub : ETag et dernier id vu). La clé d'événement (`event_key`) vient d'un identifiant du fournisseur.

## run_db (run-service)

| Table | Rôle | Contraintes notables |
|---|---|---|
| `runs` | Un run : workflow et version, utilisateur, mode (`live`, `test`), statut, clé de l'événement déclencheur, erreur, horodatages. | `CHECK` : `finished_at` renseigné **si et seulement si** le statut est terminal. Index `(user_id, created_at desc, id desc)` et `(workflow_id, created_at desc)`. |
| `run_steps` | Un step par node : type, position, statut, numéro de tentative, items d'entrée (secrets masqués) et de sortie, `truncated`, erreur. | Clé `(run_id, node_id)`. |

**Un run terminé n'est jamais réécrit.** Le trigger PostgreSQL `runs_guard` (migration `c7e2a91d4f30`) refuse :

- tout changement de l'identité d'un run (id, utilisateur, workflow, version, mode), à tout moment ;
- tout changement du statut, de la date de fin ou de l'erreur d'un run `succeeded`, `failed` ou `cancelled`.

En amont, `app/transitions.py` applique les événements dans un ordre qui ne recule jamais (`queued` → `running` → terminal), ce qui rend la consommation idempotente : un événement relivré ou en retard ne défait rien.

C'est le seul stockage des exécutions : l'historique, la page des runs et les futures métriques (SYS-OBS) lisent tous `run_db`.

## Structures échangées

Ces structures ne sont pas des tables, mais elles portent le modèle entre services. Leur contrat fait foi.

| Structure | Contrat | Remarques |
|---|---|---|
| Définition d'un workflow | `doc/api/v0/workflow.openapi.yaml` (`WorkflowInput`) | Stockée telle quelle dans `workflow_versions.definition`. |
| Catalogue | `doc/api/v0/catalog.asyncapi.yaml`, servi par `/api/v1/catalog` et `/about.json` | Généré par le registre de `area-nodes`, jamais écrit à la main. `catalogHash` sert d'ETag et de référence de version. |
| Enveloppe des messages | `doc/api/v0/*.asyncapi.yaml` | `messageId`, `type`, `schemaVersion`, `occurredAt`, `attempt`, `traceparent`, `data`. |
| Job `workflow.run` | `doc/api/v0/jobs.asyncapi.yaml` | `runId`, `workflowId`, `version`, `userId`, `mode`, `triggerEvent { key, occurredAt, data }`. |
| Événements `run.*` | `doc/api/v0/run.asyncapi.yaml` | Seule source de `run_db`. Items limités à 64 Kio, secrets masqués avant publication. |
| Poll et webhooks | `doc/api/v0/trigger.asyncapi.yaml` | `trigger.poll`, `trigger.webhook`, `trigger.polled { events[], cursor }` (curseur vide pour le mode webhook). |

## Rétention et suppression

| Donnée | Règle actuelle | À venir |
|---|---|---|
| Workflows | Suppression logique (`deleted_at`) ; les versions restent pour les runs passés. | Purge à la suppression du compte (T112). |
| Runs et steps | Conservés. | Durée de rétention à fixer. |
| `seen_events` | Conservés. | Purge à 30 jours, le curseur suffisant au-delà (T131, #205). |
| Jetons OAuth2 | Remplacés à chaque reconnexion ou refresh. | Révocation et `connection.revoked` (T116, #167). |
| États OAuth2 / OIDC, codes, liens de confirmation | Expiration courte, purge des lignes expirées. | |
| Données non textuelles entre nodes (fichiers) | Le type `file` existe dans les nodes ; pas encore de stockage. | Représentation et rétention à décider (T019, #100). |
