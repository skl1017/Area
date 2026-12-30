# Modèle de workflow et sémantique des échecs

Ce document décrit ce que le code fait aujourd'hui. Le plan d'origine est dans [`ARCHITECTURE.md`](ARCHITECTURE.md) ; les écarts et ce qui reste à livrer sont signalés par le ticket concerné.

| Sujet | Où c'est implémenté |
|---|---|
| Stockage, versions, validation à l'enregistrement | `backend/workflow` (Ruby) : `app/models/workflow.rb`, `app/services/workflow_*_validator.rb`, `app/services/template_reference.rb` |
| Exécution d'un run | `backend/worker/internal/engine` (Go) |
| Retries, `q.dead`, événements `run.*` | `backend/worker/internal/jobs`, `internal/consume`, `internal/runevents` |
| Templates `{{ nodeId.key }}` | `backend/shared-node/template` (Go), rejoué par `template_reference.rb` |
| Détection des événements | `backend/hook` (Go) et `backend/worker/internal/polls` |
| Contrats | `doc/api/v0/workflow.openapi.yaml`, `jobs.asyncapi.yaml`, `run.asyncapi.yaml`, `trigger.asyncapi.yaml` |

## Vocabulaire

- **Node** : une étape. Trois sortes (`kind`) : `trigger` (l'Action qui démarre le workflow), `reaction` (une REAction), `condition` (`core.condition`, la seule).
- **Workflow** : un trigger, des nodes et des arêtes entre eux. Chaque enregistrement crée une **version** immuable.
- **Item** : un objet JSON qui circule entre nodes. Un node reçoit une liste d'items et publie une liste d'items.
- **Run** : une exécution d'une version pour **un** événement du trigger. Il a un **step** par node.

## Définition d'un workflow

Un workflow est un graphe générique `trigger` + `nodes` + `edges`, stocké tel quel en JSONB (`workflow_versions.definition`). Le modèle ne fixe aucun maximum : ni nombre de réactions, ni nombre de nodes. Les règles du sujet sont appliquées par le validateur, pas par la forme des données.

```json
{
  "name": "Issue critique",
  "trigger": { "type": "github.issue_opened", "connectionId": "0193a6c4-…", "config": { "repo": "acme/api" } },
  "nodes": [
    { "id": "cond_1", "type": "core.condition",
      "config": { "left": "{{ trigger.labels }}", "operator": "contains", "right": "critical" } },
    { "id": "node_1", "type": "discord.send_message", "connectionId": "0193a6c4-…",
      "config": { "content": "Issue critique : {{ trigger.title }} {{ trigger.url }}" } },
    { "id": "node_2", "type": "github.comment_issue", "connectionId": "0193a6c4-…",
      "config": { "repo": "acme/api", "issueNumber": "{{ trigger.number }}", "body": "Équipe prévenue." } }
  ],
  "edges": [
    { "from": "trigger", "to": "cond_1" },
    { "from": "cond_1", "to": "node_1", "branch": "true" },
    { "from": "node_1", "to": "node_2" }
  ]
}
```

- Le trigger a toujours l'id `trigger`, réservé.
- `config` donne une valeur aux `inputs` que le node déclare dans le catalogue.
- `connectionId` désigne une connexion OAuth2 de l'utilisateur (connector-service) quand le node en exige une (`requires`).
- Une arête qui sort de la condition porte `branch: "true"` ou `"false"` ; aucune autre arête n'en porte.

### Cycle de vie

| Action (API `/api/v1/workflows`) | Effet |
|---|---|
| `POST` | Valide, crée le workflow **désactivé** avec sa version 1. |
| `PUT /{id}` | Valide, crée la version `n + 1` ; l'ancienne reste en base, inchangée. Si le workflow est actif, `workflow.activated` est republié avec la nouvelle version. |
| `POST /{id}/enable` | Publie `workflow.activated` (outbox) ; hook-service crée la souscription du trigger. Refusé (`409 WORKFLOW_NEEDS_UPDATE`) si le workflow est `needs_update`. |
| `POST /{id}/disable` | Publie `workflow.deactivated` ; la souscription est supprimée. |
| `DELETE /{id}` | Suppression logique (`deleted_at`), désactivation comprise. |
| `POST /{id}/test` | Lance un run en mode `test` sur la version active et répond `202 { runId }` tout de suite. |

Un run garde la version qui était active quand il a été déclenché : modifier un workflow ne change pas un run déjà en file.

Le catalogue des nodes peut changer à chaque déploiement du Worker. Chaque version stocke le `catalog_hash` contre lequel elle a été validée. À la réception d'un nouveau catalogue, workflow-service compare et passe en `needs_update` les workflows dont un node a disparu ou a changé de façon incompatible (`app/services/workflow_staleness.rb`, `catalog_compatibility.rb`). Un tel workflow ne peut plus être activé ni testé tant qu'il n'est pas réenregistré.

## Validation à l'enregistrement

Toute création ou modification est validée en entier avant d'être stockée. Un refus répond `422` en `application/problem+json` (RFC 9457) avec `code: WORKFLOW_INVALID` et la liste complète des erreurs, chacune avec `location`, `code`, `message` et, si possible, `nodeId`.

**Structure du graphe** (`workflow_structure_validator.rb`)

| Code | Règle |
|---|---|
| `DUPLICATE_NODE_ID` | Ids uniques ; `trigger` est réservé. |
| `UNKNOWN_EDGE_END` | Chaque arête relie des nodes existants. |
| `UNREACHABLE_NODE` | Chaque node est atteignable depuis le trigger (graphe connexe). |
| `CYCLE` | Aucun cycle. |
| `MERGE` | Un node a au plus un prédécesseur : les branches ne fusionnent pas. |
| `MULTIPLE_SUCCESSORS` | Un node qui n'est pas une condition a au plus un successeur. |
| `INVALID_BRANCH` | `branch` seulement en sortie de condition, et au plus une arête `true` et une `false`. |
| `TOO_MANY_CONDITIONS` | Au plus une condition par workflow. |
| `CONDITION_IN_BRANCH` | Jamais de condition dans la branche d'une autre. |

**Contre le catalogue** (`workflow_catalog_validator.rb`)

| Code | Règle |
|---|---|
| `UNKNOWN_NODE_TYPE` | Le `type` existe dans le catalogue courant. |
| `NOT_A_TRIGGER`, `TRIGGER_IN_NODES` | Le trigger est de `kind: trigger`, et lui seul. |
| `UNKNOWN_INPUT`, `MISSING_INPUT` | `config` ne contient que des inputs déclarés, et tous les inputs requis. |
| `INVALID_INPUT_TYPE` | Une valeur littérale respecte le type de l'input et sa liste de valeurs (`enum`). |
| `NOT_TEMPLATABLE` | `{{ }}` n'est accepté que dans un input `templatable`. |
| `TEMPLATE_SYNTAX` | Seul `{{ nodeId.key }}` (ou `nodeId.key.sous_cle`, ou `nodeId.key[0]` avec un index numérique sans zéro en tête) est accepté entre les accolades. Aucun filtre ni expression. |
| `TEMPLATE_NOT_ANCESTOR` | `nodeId` est un **ancêtre** du node : on ne lit que ce qui a déjà été exécuté sur ce chemin. |
| `TEMPLATE_UNKNOWN_KEY` | `key` est une sortie déclarée de ce node. Pour un node à sorties par instance (input marqué `outputs`), ce sont les clés saisies dans sa config. Sous une sortie de type `object` ou `file`, un chemin plus profond est accepté. |

Les deux implémentations du parser (Go pour l'exécution, Ruby pour la validation) rejouent le même jeu de cas, `backend/shared-node/template/testdata/cases.json` : c'est ce qui garantit qu'une référence acceptée à l'enregistrement se résout à l'exécution.

Choix du groupe, faute de règle dans le sujet :

- **Une branche vide est valide.** Une condition sans arête `false` termine simplement le run pour les items qui la prennent.
- Un workflow peut n'avoir aucun node après le trigger ; il ne fait alors rien.

## Données entre nodes

Chaque node déclare ses **inputs** et ses **outputs** (les clés qu'il publie). Un input `templatable` peut contenir des références `{{ nodeId.key }}` vers les sorties d'un ancêtre.

- **Aucune évaluation.** Le parser n'accepte que des identifiants séparés par des points. Pas d'expression, de filtre, d'appel ni d'échappement : `{{` est réservé dans un input templatable.
- **Valeur typée ou texte.** Un input qui n'est qu'une référence reçoit la valeur telle quelle (nombre, objet…). Une référence au milieu d'un texte est remplacée par sa forme texte.
- **Valeur absente à l'exécution** (clé absente ou `null`) :
  - input **requis** → le node échoue avec `MISSING_VALUE`, non retryable : le run s'arrête ;
  - input **optionnel** → chaîne vide. Pour un input non textuel, une chaîne vide laisse l'input non renseigné.
- **Conversion.** Après résolution, la valeur est ajustée au type de l'input : un `number` ou `boolean` accepte sa forme texte (`"42"`, `"true"`). Une valeur inconvertible échoue avec `INVALID_INPUT`, non retryable.
- **Lignée.** Chaque item garde la trace de ses ancêtres. `{{ trigger.title }}` vise l'événement qui a lancé le run ; `{{ node_1.id }}` vise l'item que `node_1` a produit pour **cet** item, pas un autre.

## Exécution d'un run

1. **Déclenchement.** hook-service (événement nouveau d'un trigger) ou workflow-service (mode test) écrit un job `workflow.run` dans son outbox, dans la même transaction que son état. Le relais le publie sur RabbitMQ (`area.jobs` → `q.workflow.run`). hook-service publie aussi `run.queued`, pour que le run apparaisse dans l'historique avant même d'être pris.
2. **Prise en charge.** Un Worker reçoit le job (ack manuel), charge la version demandée auprès de workflow-service (`/internal`, jeton de service) et publie `run.started`.
3. **Plan.** Les nodes sont ordonnés en profondeur depuis le trigger, branche `true` avant branche `false`. Le trigger publie les données de l'événement comme unique item initial.
4. **Chaque node**, dans l'ordre : résolution des templates pour chaque item, appel de `Run` (ou `DryRun` en mode test), rattachement de chaque item produit à son item parent, `run.step.started` puis `run.step.completed`.
   - `cardinality: one` : un item produit par item reçu, dans le même ordre.
   - `cardinality: many` : le node est appelé item par item et peut produire 0 ou N items.
   - Un node qui ne reçoit aucun item est `skipped`.
5. **Condition.** Chaque item suit la branche `true` ou `false` selon son `result`. Une branche absente termine le chemin de cet item.
6. **Fin.** `run.finished` avec `succeeded` ou `failed`, puis ack du job.

run-service consomme les événements `run.*` et construit l'historique (`GET /api/v1/runs`, `GET /api/v1/runs/{id}`, flux SSE `/events`). Les inputs marqués `secret` y sont remplacés par `"***"` ; au-delà de 64 Kio, les items sont tronqués (`truncated: true`).

En **mode test**, le Worker appelle `DryRun` au lieu de `Run` : même chemin, mêmes événements, mais aucun effet chez le fournisseur. Chaque node renvoie des sorties plausibles, pour que la suite du workflow puisse être testée.

### Statuts

| Run | Sens |
|---|---|
| `queued` | Job créé, pas encore pris par un Worker. |
| `running` | Un Worker l'exécute (ou va le réessayer). |
| `succeeded` | Tous les nodes atteints ont réussi. |
| `failed` | Un node a échoué sans retry possible, ou les retries sont épuisés, ou le run a dépassé 5 min. |
| `cancelled` | Prévu par le contrat, pas encore produit. |

| Step | Sens |
|---|---|
| `pending` → `running` → `succeeded` / `failed` | Exécution normale d'un node. |
| `skipped` | Le node n'a pas été exécuté : un node précédent a échoué, ou aucun item ne lui est parvenu (branche non prise, sortie vide). |

Un run terminé n'est plus jamais réécrit : un trigger PostgreSQL (`runs_guard`) refuse toute modification de son statut, de sa date de fin ou de son erreur (voir [`persistence.md`](persistence.md)).

## Sémantique des échecs

Un node signale un échec par une `NodeError { code, message, retryable }`, jamais dans ses items. C'est ce booléen qui décide de la suite.

| Situation | Résultat | Retry |
|---|---|---|
| `NodeError` non retryable (`MISSING_VALUE`, `INVALID_INPUT`, `AUTH_REQUIRED`, `NOT_FOUND`…) | Step `failed`, nodes suivants `skipped`, run `failed` avec le code du node. | Non |
| `NodeError` retryable (`RATE_LIMITED`…) ou erreur non typée (réseau…) | Le job repart en file d'attente. | Oui |
| Node au-delà de **30 s** | `TIMEOUT`, retryable. | Oui |
| Run au-delà de **5 min** | Step en cours `failed` (`TIMEOUT`), suite `skipped`, run `failed`. | Non |
| Panique dans un node | `NODE_PANIC`, non retryable. | Non |
| Version de workflow introuvable | Run `failed` (`VERSION_NOT_FOUND`). | Non |
| Définition inexécutable (type inconnu du Worker, graphe invalide) | Run `failed` (`UNKNOWN_NODE_TYPE`, `INVALID_WORKFLOW`). | Non |
| workflow-service injoignable, événement non confirmé par le broker | Erreur transitoire. | Oui |
| Message illisible ou hors contrat | Envoyé tel quel dans `q.dead`, sans run. | Non |
| Worker arrêté ou tué pendant un run | Job non acquitté : RabbitMQ le redonne à un autre Worker. | Redélivrance |

**Retries.** Un job en échec transitoire est republié avec `attempt + 1` dans une file d'attente temporisée : **5 s**, puis **30 s**, puis **5 min**. Au-delà de la troisième tentative, le Worker abandonne : il publie `run.finished` en `failed` (code du node fautif, ou `RETRIES_EXHAUSTED`) et dépose le job dans `q.dead`, d'où il peut être inspecté (interface RabbitMQ). Une panique du Worker lui-même abandonne aussitôt (`WORKER_PANIC`). Détails de la topologie : `ARCHITECTURE.md`, « Retries et q.dead ».

**Pas de double effet.** Un retry rejoue toute la version. Tant que le checkpoint par node n'existe pas (T132, #212), un job `live` n'est **jamais** réessayé dès qu'une réaction a réussi dans cette tentative : il est abandonné plutôt que de créer une deuxième issue ou d'envoyer un deuxième message. Le prix est qu'une panne transitoire après une réaction réussie termine le run en `failed`.

**Livraison.** Les messages sont livrés au moins une fois (at-least-once) : ack manuel, publisher confirms, outbox transactionnelle côté producteurs, queues quorum durables. Les doublons sont absorbés par les identifiants : `runId` unique côté run-service, `(subscription_id, event_key)` unique côté hook-service.

## Détection des événements (hooks)

hook-service décide **quand** regarder ; le Worker sait **comment** (code du trigger dans `area-nodes`).

1. Activation d'un workflow → souscription en statut `baseline`.
2. Un scheduler prend les souscriptions dues (`FOR UPDATE SKIP LOCKED`, plusieurs instances possibles sans double poll), publie `trigger.poll` et fixe la prochaine échéance avec un peu d'aléa (jitter).
3. Le Worker appelle `Poll(config, cursor)` et renvoie les événements et le nouveau curseur (`trigger.polled`).
4. hook-service, dans **une** transaction : insère les clés dans `seen_events` (`ON CONFLICT DO NOTHING`), écrit un `workflow.run` dans l'outbox pour chaque clé réellement nouvelle, met à jour le curseur.
5. Le premier poll (`baseline`) enregistre le curseur sans lancer de run : l'historique antérieur à l'activation n'est jamais rejoué.

Un même événement ne lance donc jamais deux runs, même si le poll est relivré. La clé (`event_key`) vient du fournisseur : par exemple l'id de l'issue suivi de `:opened` pour GitHub.

Un poll en échec est journalisé par le Worker ; hook-service le relance à l'échéance suivante. Le statut `paused_auth` (connexion révoquée ou refresh refusé) existe dans le schéma, mais rien ne l'affecte encore (T116, #167).

### Webhooks entrants (`webhook.received`)

Parallèle au polling, l'utilisateur enregistre un webhook (`/api/v1/webhooks`), configure la même URL et le même secret chez GitHub, Linear ou un client custom, puis choisit le trigger `webhook.received` avec le `webhookId` dans le builder.

1. `POST /hooks/{webhookId}` : hook-service vérifie le HMAC **avant** d'écrire (401 sinon). Il conserve un exemple par type d'événement et enqueue `trigger.webhook` pour chaque souscription active en `mode = webhook` liée à ce webhook.
2. Le Worker parse le JSON (`event`, `body` sur les sorties du trigger) et publie `trigger.polled` ; `event_key` = `X-Area-Delivery`.
3. Même déduplication que le poll : `seen_events`, puis `workflow.run`. Filtrer par type d'événement : condition sur `{{ trigger.event }}`.

Détails des signatures et limites : `doc/adr/0011-webhook-received-trigger.md` et `doc/api/v0/hook.openapi.yaml`.

#### Champs d'exemple dans le builder

Le catalogue déclare que `webhook.received` publie `event` et `body`. `body` est un objet : le moteur accepte donc un chemin plus profond, par exemple `{{ trigger.body.issue.title }}`. Le builder propose ces sous-champs à partir des **exemples réellement reçus**, pas d'un schéma figé.

Le flux va du premier appel webhook jusqu'à l'insertion d'une référence :

1. Un service externe (ou `curl`) appelle l'URL du webhook. hook-service vérifie l'auth, enregistre le dernier corps par type d'événement, et le garde comme exemple.
2. Dans le builder, le workflow a un trigger `webhook.received` lié à ce webhook. Sur une étape suivante, l'utilisateur ouvre « Insérer une valeur ».
3. Le picker lit le `webhookId` du trigger, puis appelle `GET /api/v1/webhooks/{id}/samples`.
4. `samplePaths` (`frontend/shared/src/workflow/sample-paths.ts`) parcourt chaque corps reçu et liste les champs valides (`issue.title`, `fields[0].value`, etc.) : clés identifiant et index entre crochets, profondeur, nombre de chemins et nombre d’éléments par tableau bornés. `sampleReferences` les transforme en `{{ trigger.body.issue.title }}` ou `{{ trigger.body.fields[0].value }}`.
5. L'utilisateur clique un champ : la référence est collée dans l'input. À l'exécution, le moteur lit cette clé dans le `body` du run, sans évaluer de code. Un index dépend de l’ordre du tableau dans l’événement reçu (si le formulaire ou la liste change, `fields[2]` peut désigner un autre élément).

Sans exemple encore reçu, le picker affiche les sorties du catalogue (`event`, `body`) et invite à envoyer un premier appel.

## Ce qui reste à livrer

| Sujet | Ticket |
|---|---|
| Checkpoint : sauter les nodes déjà réussis lors d'un retry, clé d'idempotence `runId:nodeId` | T132 (#212) |
| Backoff exponentiel des polls en échec (plafond 1 h), état du hook visible, purge de `seen_events` à 30 jours | T131 (#205) |
| `run.queued` publié aussi par workflow-service pour les runs de test | T227 (#238) |
| Listes dynamiques du builder (`node.options`) | T133 (#206) |
| Statut `cancelled` | non planifié |
