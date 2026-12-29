# workflow-service — chemin des données

Ce service **enregistre** les workflows et **sert le catalogue** annoncé par le Worker.

Les routes des workflows sont sous `/api/v1/workflows`. Toutes demandent `Authorization: Bearer <JWT>`. Le `sub` du jeton est le `user_id`. Un workflow d'un autre utilisateur répond **404**, jamais 403.

## Créer ou modifier

```mermaid
flowchart TD
  client[Client]
  auth[Authentication]
  schema[WorkflowInputValidator]
  rules[WorkflowValidator]
  db[(workflows + workflow_versions)]
  client -->|"POST ou PUT JSON"| auth
  auth -->|"sub = user_id"| schema
  schema --> rules
  rules -->|"definition jsonb"| db
  db -->|"201 ou 200"| client
```

1. Le jeton est vérifié localement avec le JWKS d'auth-service (`Jwks` + `JwtVerifier`).
2. Le corps est validé contre `app/schemas/workflow_input.json` (forme du JSON seulement : nom, trigger, nodes, edges). Puis, dans la transaction d'enregistrement et sous le verrou `SHARE` de `CatalogSnapshot.current_for_save`, `WorkflowValidator` applique toutes les règles contre le catalogue servi et renvoie **toutes** les erreurs d'un coup :
   - `WorkflowStructureValidator` : graphe connexe, pas de cycle ni fusion, condition unique, branches.
   - `WorkflowCatalogValidator` : types connus du catalogue, trigger de kind `trigger` et aucun dans `nodes`, `config` contre les `inputs` (requis, clés inconnues, type, `options`), et références `{{ nodeId.key }}` (voir « Références entre nodes »).
3. `name` va dans la table `workflows`. `trigger`, `nodes` et `edges` vont dans `workflow_versions.definition`.
4. `POST` crée la version **1**, désactivée (`enabled: false`).
5. `PUT` crée la version **suivante** et met à jour `active_version`. L'ancienne ligne n'est jamais modifiée (trigger PostgreSQL + `readonly?`).
6. Chaque version garde dans `catalog_hash` le hash du catalogue contre lequel elle a été validée. Elle est donc `ready` à l'enregistrement. Avant la première annonce d'un Worker, rien ne peut être validé : `POST` et `PUT` répondent 503. Seules des versions enregistrées avant T049 peuvent avoir un `catalog_hash` NULL. Un `PUT` est la seule façon de sortir de `needs_update` (voir « Changement incompatible du catalogue »).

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
| Graphe, type, `config` ou référence `{{ }}` invalide | 422 | `WORKFLOW_INVALID` |
| Modèle modifié, ou signé ailleurs | 422 | `TEMPLATE_SIGNATURE_INVALID` |
| `format` ou `formatVersion` d'un modèle non pris en charge | 422 | `TEMPLATE_VERSION_UNSUPPORTED` |
| Test ou activation d'un workflow `status = needs_update` | 409 | `WORKFLOW_NEEDS_UPDATE` |
| Catalogue ou libellés demandés, ou workflow enregistré, avant la première annonce d'un Worker | 503 (+ `Retry-After: 5`) | `CATALOG_UNAVAILABLE` |
| Locale de `/api/v1/catalog/i18n/{locale}` autre que `en` ou `fr` | 422 | `VALIDATION_FAILED` (`path.locale`) |

`VALIDATION_FAILED` porte un tableau `errors` (`location`, `code`, `message`), par exemple `body.name` ou `query.cursor`.

`WORKFLOW_INVALID` utilise le même format, avec des `code` de règle (`CYCLE`, `UNKNOWN_NODE_TYPE`, `MISSING_INPUT`, `TEMPLATE_UNKNOWN_KEY`, …, liste complète dans la réponse `WorkflowInvalid` de `doc/api/v0/workflow.openapi.yaml`) et un `nodeId` quand l'erreur concerne un node. Les codes `CONNECTION_*` ne sont pas encore vérifiés.

### Références entre nodes

Une chaîne d'un input `templatable` peut contenir `{{ nodeId.key }}`. `TemplateReference` est le portage de `Validate` de `shared-node/template` : son test rejoue `shared-node/template/testdata/cases.json`, comme le Worker.

- Syntaxe stricte `nodeId.key(.key)*`, jamais évaluée, sinon `TEMPLATE_SYNTAX`. Un `{{` dans un input non templatable : `NOT_TEMPLATABLE`.
- `nodeId` doit être un ancêtre : un sommet qui atteint le node par les arêtes (`trigger` compris, jamais lui-même, ni une autre branche). Sinon `TEMPLATE_NOT_ANCESTOR`.
- `key` doit être une sortie déclarée de cet ancêtre (`outputs[].key` du catalogue), sinon `TEMPLATE_UNKNOWN_KEY`. Sous une sortie de type `object` ou `file`, tout chemin est accepté (`{{ trigger.author.login }}`) : le catalogue ne décrit pas sa forme, une valeur absente sera `MISSING_VALUE` au run.
- Pour un node `dynamicOutputs`, les clés sont les chaînes de l'input `outputKeys` **dans la `config` de cette instance** : `ai.extract` avec `fields: ["customer"]` publie `customer`, et rien d'autre. Ces clés doivent être des identifiants distincts.
- Une chaîne d'un input templatable passe par le `fit` du Worker, même sans `{{ }}` : `"42"` vaut un nombre, `"true"` un booléen, `""` laisse un input optionnel vide. Une chaîne avec `{{ }}` n'est pas contrôlée contre le type. Seules les valeurs de premier niveau de `config` sont lues, comme au run.

Échecs **hors** de cette table :

- Postgres down : la requête HTTP lève une erreur Rails (500). `/health/ready` répond 503.
- Rabbit down **au moment du test** : la ligne `outbox` est déjà écrite, le client a son 202. Le relais réessaie tant que `sent_at` est vide. Si le relais lui-même plante, il logue et le thread s'arrête ; les lignes restent en base.
- Publish Rabbit sans confirmation : `sent_at` n'est pas rempli, la ligne sera reprise.
- Le Worker ou run-service n'existent pas encore : le message part (ou reste en outbox), personne ne crée le run. `GET /runs/{runId}` peut donc 404.

## Version pour le Worker

`GET /internal/workflows/{id}/versions/{version}?userId=…` sert au Worker la définition d'une version (`trigger`, `nodes`, `edges`) pour l'exécuter. La route n'est pas routée par la gateway (contrat : `doc/api/internal/workflow.openapi.yaml`).

- Jeton de service seulement (`ServiceAuthentication`) : audience `workflow-service`, `sub` `svc:worker`, scope `workflows:read`. Jeton absent ou invalide (un jeton utilisateur compris) : 401. Autre client ou scope : 403.
- Le workflow doit appartenir à `userId`, sinon 404. Un workflow supprimé est encore servi : un run mis en file avant la suppression charge sa version.
- Une version est immuable : le Worker la garde en cache par `workflowId:version`.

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

`OutboxRelay` est un thread démarré si `OUTBOX_RELAY=true` (pas en environnement de test Rails). Toutes les secondes il prend jusqu'à 100 lignes `sent_at` NULL (`FOR UPDATE SKIP LOCKED`), publie sur l'exchange durable `area.jobs`, attend la confirmation du broker, puis remplit `sent_at`.

Le run n'est visible et marqué `test` côté `GET /runs` qu'à réception d'un événement `run.*`, qui porte toujours `mode` (contrat `doc/api/v0/run.asyncapi.yaml`, T042 #127). Le contrat prévoit que ce service publie aussi `run.queued` dans la même transaction d'outbox que le `workflow.run` ; ce n'est pas encore implémenté.

## Export en modèle

`GET /api/v1/workflows/{id}/export` renvoie la dernière version sous forme de fichier JSON à partager (`WorkflowTemplate`, ENG-TEMPLATES critère 1) :

```json
{
  "format": "area.workflow-template",
  "formatVersion": 1,
  "name": "Critical issue",
  "trigger": { "type": "github.issue_opened", "config": { "repo": "acme/api" } },
  "nodes": [{ "id": "node_1", "type": "discord.send_message", "config": { "content": "{{ trigger.title }}" } }],
  "edges": [{ "from": "trigger", "to": "node_1" }],
  "signature": "<64 caractères hexadécimaux>"
}
```

- **Liste blanche** : seuls les champs ci-dessus (et `position`, `branch`) sont copiés. Aucun `connectionId`, ni identifiant du workflow ou de son propriétaire. Les jetons OAuth2 ne sont de toute façon jamais dans cette base.
- Dans `config`, seuls les inputs déclarés par le catalogue servi et non `secret` sont gardés. Un secret tapé dans un champ ordinaire (le texte d'un message, par exemple) ne peut pas être reconnu : il reste dans le fichier, et le client web invite à relire.
- Les connexions nécessaires ne sont pas listées : elles se déduisent du `requires` de chaque type de node.
- `needs_update` : 409, comme le test et l'activation. Sans catalogue : 503, les secrets ne pouvant pas être reconnus.
- **Signature** (`TemplateSignature`, ADR 0012) : HMAC-SHA256 des octets exacts qui précèdent la ligne `signature`, toujours la dernière. Le fichier est donc envoyé et enregistré tel quel : le reformater le rend invalide. La vérification se fait à l'import.
- La clé vient de `TEMPLATE_SIGNING_KEY` (32 octets en base64, `openssl rand -base64 32`), une par environnement. Absente ou mal formée, le service refuse de démarrer.

## Import d'un modèle

`POST /api/v1/workflows/import?connections[github]=<id>` avec pour corps le fichier tel quel (`application/octet-stream`, 1 Mio au plus). `WorkflowImport`, dans l'ordre :

1. Signature, comparée en temps constant, avec la clé courante puis `TEMPLATE_SIGNING_KEY_PREVIOUS`. Sinon **422** `TEMPLATE_SIGNATURE_INVALID`.
2. `format` et `formatVersion`. Sinon **422** `TEMPLATE_VERSION_UNSUPPORTED`.
3. Une connexion par service requis par les nodes. Sinon **422** `WORKFLOW_INVALID`, une erreur `CONNECTION_REQUIRED` par node, qui nomme le service.
4. Les règles d'enregistrement habituelles, contre le catalogue servi.
5. Le workflow est créé, **désactivé** (**201**). Tout refus ne crée rien.

La signature prouve que le fichier vient de ce serveur et n'a pas changé, pas que son contenu est sûr : les règles de l'étape 4 restent obligatoires. Comme à la création, ce service ne connaît pas les connexions : il ne vérifie ni leur propriétaire ni leurs scopes (le client web ne propose que les bonnes, et le Worker ne reçoit un jeton que pour une connexion de `userId`).

### Versions et clés

- `formatVersion` augmente dès qu'un fichier de l'ancienne version ne peut plus être relu tel quel. L'export écrit la dernière ; l'import accepte la courante et la précédente, convertie avant validation. Seule la version 1 existe.
- Un fichier sans signature est refusé.
- `TEMPLATE_SIGNING_KEY` est propre à chaque environnement : un modèle ne s'importe que là où il a été exporté. Renouvellement : l'ancienne clé passe dans `TEMPLATE_SIGNING_KEY_PREVIOUS`, sauf si elle a fui.

## Catalogue

Le catalogue n'est jamais écrit ici : le Worker le génère depuis le registre `area-nodes` et l'annonce par `catalog.announced` à chaque connexion à RabbitMQ (contrat `doc/api/v0/catalog.asyncapi.yaml`). Ce service le stocke et le sert, **sans authentification**.

```mermaid
flowchart LR
  worker[Worker] -->|"area.events / catalog.announced"| queue[(q.workflow.catalog)]
  queue --> consumer[CatalogConsumer]
  consumer -->|"si le hash change"| db[(catalog_snapshots)]
  db --> about["GET /about.json"]
  db --> catalog["GET /api/v1/catalog"]
  db --> i18n["GET /api/v1/catalog/i18n/{locale}"]
```

1. `q.workflow.catalog` (quorum) est déclarée par le Worker **et** par ce service, avec les mêmes arguments. Une annonce faite avant le premier démarrage de workflow-service attend donc dans la queue.
2. `CatalogConsumer` est un thread démarré par Puma (`after_booted` dans `config/puma.rb`) si `CATALOG_CONSUMER=true` : jamais dans `rails db:prepare`, une console ou les tests. Il s'abonne en ack manuel, prefetch 1. Un superviseur vérifie chaque seconde que la connexion, le channel et le consumer sont vivants, et se réabonne avec un backoff (1 s → 30 s) sinon : broker injoignable au démarrage, channel fermé, consumer annulé par le broker. Après une coupure réseau, Bunny restaure lui-même la queue et le consumer.
3. Un message est validé (`type`, `occurredAt`, `schemaVersion` `1.0`, format de `catalogHash`, `services`, libellés `en` et `fr`). Invalide : il est loggé et rejeté sans requeue, le Worker le réannoncera. Base indisponible : le message reste non acké et l'écriture est réessayée avec un backoff (1 s → 30 s), pour ne pas épuiser la limite de livraisons de la queue quorum.
4. `CatalogSnapshot.record!` : un hash déjà stocké ne fait rien (un réplica resté sur l'ancienne version qui se reconnecte ne ramène pas son catalogue) ; un nouveau hash est inséré avec l'`occurredAt` de l'annonce. Le catalogue servi est celui dont `announced_at` est le plus récent, quel que soit l'ordre de stockage. Limite assumée : après un rollback vers un catalogue déjà servi, le plus récent reste servi jusqu'à l'annonce d'un nouveau hash.

Endpoints :

- `GET /api/v1/catalog` : le catalogue tel qu'annoncé. `ETag: "<catalogHash>"`, `Cache-Control: no-cache`. Avec `If-None-Match` égal (`W/` accepté, liste et `*` aussi) : **304**, sans lire le catalogue en base.
- `GET /api/v1/catalog/i18n/{locale}` : les libellés de `en` ou `fr`, même ETag, même 304.
- `GET /about.json` : format du sujet AREA, construit par `AboutDocument`. Chaque service garde son `id` comme `name` ; ses nodes `trigger` sont les `actions`, ses `reaction` les `reactions` (les conditions sont exclues), nommés par leur `type` sans le préfixe du service et décrits par leur libellé anglais. Un service sans action ni réaction n'apparaît pas. Toujours **200**, même avant le premier catalogue (`services: []`) : le déploiement attend cette route.

### Changement incompatible du catalogue

Quand `record!` stocke un nouveau hash **et** que ce catalogue devient celui servi, `WorkflowStaleness` passe à `needs_update` les workflows non supprimés encore `ready` dont la version active n'est plus compatible (`CatalogCompatibility`). Pour chaque type utilisé (`trigger.type` et `nodes[].type`), il y a trois cas d'incompatibilité :

| Raison | Cas |
|---|---|
| `NODE_REMOVED` | le type n'existe plus dans le catalogue servi |
| `VERSION_CHANGED` | sa `version` diffère de celle du catalogue `catalog_hash` de la version (montée ou descente) |
| `KIND_CHANGED` | son `kind` diffère |

- La `version` d'un node monte quand ses entrées ou sorties changent (`Meta.Version` dans `shared-node`). Les règles fines (config contre `inputs`, templates contre `outputs`) sont appliquées à l'enregistrement de la version suivante.
- Une version enregistrée sans `catalog_hash` (avant tout catalogue), ou dont le snapshot a disparu, est comparée au catalogue servi juste avant le nouveau. S'il n'y en a pas, seul `NODE_REMOVED` est vérifiable.
- Le marquage se fait dans la transaction qui stocke le catalogue. S'il échoue, rien n'est stocké et `CatalogConsumer` réessaie le message, sinon le hash déjà stocké empêcherait de recommencer. Une annonce tardive d'un ancien hash n'est pas servie et ne marque rien.
- Concurrence : `record!` prend un verrou `SHARE ROW EXCLUSIVE` sur `catalog_snapshots`, et `POST` / `PUT` un verrou `SHARE` (`CatalogSnapshot.current_for_save`) avant tout verrou de ligne. Une version est donc soit enregistrée avec le nouveau hash, soit visible par le marquage.
- `enabled` ne change pas automatiquement : `disable` / `DELETE` publient `workflow.deactivated`. Un workflow `needs_update` répond 409 à `POST /test` et à `POST /enable`.
- Limite assumée : un workflow reste `needs_update` tant qu'une nouvelle version n'est pas enregistrée, même si un catalogue suivant redevient compatible.
- Chaque workflow marqué est loggé (`workflow <id> v<n> needs_update: <type> <raison>`), avec un total par catalogue.
