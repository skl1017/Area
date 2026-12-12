# workflow-service — chemin des données

Ce service **enregistre** les workflows.

Les routes publiques sont sous `/api/v1/workflows`. Toutes demandent `Authorization: Bearer <JWT>`. Le `sub` du jeton est le `user_id`. Un workflow d'un autre utilisateur répond **404**, jamais 403.

## Créer ou modifier

```mermaid
flowchart TD
  client[Client]
  auth[Authentication]
  schema[WorkflowInputValidator]
  db[(workflows + workflow_versions)]
  client -->|"POST ou PUT JSON"| auth
  auth -->|"sub = user_id"| schema
  schema -->|"definition jsonb"| db
  db -->|"201 ou 200"| client
```

1. Le jeton est vérifié localement avec le JWKS d'auth-service (`Jwks` + `JwtVerifier`).
2. Le corps est validé contre `app/schemas/workflow_input.json` (forme du JSON seulement : nom, trigger, nodes, edges), puis `WorkflowStructureValidator` (graphe connexe, pas de cycle ni fusion, condition unique, branches).
3. `name` va dans la table `workflows`. `trigger`, `nodes` et `edges` vont dans `workflow_versions.definition`.
4. `POST` crée la version **1**, désactivée (`enabled: false`).
5. `PUT` crée la version **suivante** et met à jour `active_version`. L'ancienne ligne n'est jamais modifiée (trigger PostgreSQL + `readonly?`).

`DELETE` ne supprime pas la ligne : `deleted_at` est rempli, `enabled` passe à `false`. Si le workflow était activé, une ligne `workflow.deactivated` est écrite dans l'outbox (même transaction). Les lectures suivantes ne la voient plus. Un run déjà lancé peut encore charger sa version.

`PUT` sur un workflow **activé** republie `workflow.activated` avec la nouvelle version ; sur un workflow désactivé, aucun événement de cycle de vie.

`GET /api/v1/workflows` renvoie les workflows du `user_id`, du plus récent au plus ancien, par pages (`limit` + `cursor`).

## Activer / désactiver

`POST /api/v1/workflows/{id}/enable` et `POST …/disable` changent `enabled` et, seulement si l'état change vraiment, insèrent un événement dans l'outbox (`area.events`, routing key `workflow.activated` ou `workflow.deactivated`). Un second appel idempotent ne duplique pas la ligne.

```mermaid
sequenceDiagram
  participant Client
  participant API as WorkflowsController
  participant DB as workflows_et_outbox
  participant Relay as OutboxRelay
  participant MQ as area.events

  Client->>API: POST /workflows/{id}/enable
  API->>DB: enabled=true + workflow.activated
  API-->>Client: 200 Workflow
  Relay->>MQ: topic workflow.activated
```

L'enveloppe contient `workflowId`, `version` active, `userId`, et l'objet `trigger` de la version courante. hook-service consomme RabbitMQ ; il ne lit pas cette base.

`enable` refuse un workflow `status = needs_update` (**409** `WORKFLOW_NEEDS_UPDATE`), comme le mode test.


## Si quelque chose échoue

Toutes les erreurs volontaires sont du JSON `application/problem+json` avec un `code`.

| Situation | Statut | `code` |
|---|---|---|
| Pas de Bearer, jeton invalide, expiré, mauvais `iss` / `aud`, `kid` inconnu, JWKS injoignable | 401 | `UNAUTHORIZED` |
| Workflow absent, supprimé, ou à quelqu'un d'autre | 404 | `NOT_FOUND` |
| JSON illisible, champs manquants, `limit` hors 1–100, curseur illisible, `triggerData` qui n'est pas un objet | 422 | `VALIDATION_FAILED` |
| Graphe invalide (cycle, fusion, condition dans une branche, etc.) | 422 | `WORKFLOW_INVALID` |
| Test ou activation d'un workflow `status = needs_update` | 409 | `WORKFLOW_NEEDS_UPDATE` |

`VALIDATION_FAILED` porte un tableau `errors` (`location`, `code`, `message`), par exemple `body.name` ou `query.cursor`.

`WORKFLOW_INVALID` utilise le même format, avec des `code` de règle (`CYCLE`, `MERGE`, `INVALID_BRANCH`, …) et un `nodeId` quand l'erreur concerne un node. Catalogue, `config` et templates `{{ }}` viendront dans d'autres tickets.

Échecs **hors** de cette table :

- Postgres down : la requête HTTP lève une erreur Rails (500). `/health/ready` répond 503.
- Rabbit down **au moment du test** : la ligne `outbox` est déjà écrite, le client a son 202. Le relais réessaie tant que `sent_at` est vide. Si le relais lui-même plante, il logue et le thread s'arrête ; les lignes restent en base.
- Publish Rabbit sans confirmation : `sent_at` n'est pas rempli, la ligne sera reprise.
- Le Worker ou run-service n'existent pas encore : le message part (ou reste en outbox), personne ne crée le run. `GET /runs/{runId}` peut donc 404.

## Mode test

`POST /api/v1/workflows/{id}/test` ne lance pas le workflow dans ce processus. Il **note** un travail à faire, puis répond.

```mermaid
sequenceDiagram
  participant Client
  participant API as WorkflowsController
  participant DB as outbox
  participant Relay as OutboxRelay
  participant MQ as RabbitMQ

  Client->>API: POST /workflows/{id}/test
  API->>API: 404 ou 409 si besoin
  API->>DB: INSERT payload mode=test
  API-->>Client: 202 runId
  Relay->>DB: lignes sent_at vide
  Relay->>MQ: area.jobs / workflow.run
  Relay->>DB: sent_at = maintenant
```

Le body est optionnel. `triggerData` est copié tel quel dans l'événement. S'il est absent, `data` de l'événement est `{}`.

La ligne outbox contient l'enveloppe `workflow.run` : `runId` (UUIDv7 créé ici), `workflowId`, `version` active, `userId`, `mode: "test"`, `triggerEvent.key = "test:{runId}"`.

Réponse : **202**, en-tête `Location: /api/v1/runs/{runId}`, corps `{ runId, workflowId, version }`. Ça marche que le workflow soit activé ou non.

`OutboxRelay` est un thread démarré si `OUTBOX_RELAY=true` (pas en environnement de test Rails). Toutes les secondes il prend jusqu'à 100 lignes `sent_at` NULL (`FOR UPDATE SKIP LOCKED`), publie selon la colonne `exchange` (`area.jobs` en direct, `area.events` en topic), attend la confirmation du broker, puis remplit `sent_at`.

Le run n'est visible et marqué `test` côté `GET /runs` qu'à réception d'un événement `run.*`, qui porte toujours `mode` (contrat `doc/api/v0/run.asyncapi.yaml`, T042 #127). Le contrat prévoit que ce service publie aussi `run.queued` dans la même transaction d'outbox que le `workflow.run` ; ce n'est pas encore implémenté.
