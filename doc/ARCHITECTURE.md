# AREA — Architecture micro-services

Nov 29, 2026 · @vv

## Vue d'ensemble

AREA est découpé en sept services autour d'un bus RabbitMQ : les services HTTP gèrent utilisateurs, connexions et workflows, et un Worker stateless exécute toutes les Actions et REActions depuis une librairie unique, `area-nodes`.

&#91;embedded content: architecture · 7 services, 1 bus, 1 librairie de nodes\]

Les clients ne parlent qu'à la gateway ; seul le Worker appelle les Services tiers, avec des tokens fournis par connector-service.

Principes directeurs :

- Une responsabilité et une base par service ; HTTP pour lire, RabbitMQ pour tout ce qui déclenche du travail.
- Une seule implémentation par node, dans `area-nodes` ; catalogue, validation et formulaires clients en sont dérivés.
- Confiance par jetons signés : auth-service émet, chaque service vérifie avec le JWKS.
- Livraison at-least-once plus idempotence, plutôt qu'un exactly-once illusoire.
- Contrats explicites et versionnés : OpenAPI pour HTTP, JSON Schema pour les messages, catalogue pour les nodes.

## Découpage en micro-services

Sept services applicatifs derrière une gateway unique, chacun propriétaire de sa base. Le code des Actions et REActions n'existe qu'à un endroit : la librairie `area-nodes`, chargée uniquement par le Worker.

| Service | Responsabilité | Données possédées | Échanges |
| --- | --- | --- | --- |
| gateway | Point d'entrée HTTP unique, routage, TLS, rate limiting, UI OpenAPI agrégée | aucune | route vers les services publics |
| auth-service | Comptes, confirmation email, login local et OIDC, émission des JWT, JWKS, jetons de service | users, accounts, refresh\_tokens, service\_clients | publie `user.deleted` |
| connector-service | Abonnement aux Services tiers (OAuth2), stockage chiffré et refresh des credentials délégués | connections, oauth\_states | providers OAuth2 ; publie `connection.revoked` |
| workflow-service | CRUD des workflows, validation structurelle et des références, versions, catalogue | workflows, workflow\_versions, catalog\_snapshots, outbox | publie `workflow.activated` / `deactivated` ; consomme `catalog.announced` |
| hook-service | Planification des polls, réception des webhooks, déduplication, déclenchement des runs | trigger\_subscriptions, webhooks, seen\_events, outbox | publie `trigger.poll`, `trigger.webhook`, `workflow.run` ; consomme `trigger.polled` |
| worker (×N) | Exécute tous les nodes : poll des triggers, parsing des webhooks, réactions, conditions, moteur de workflow | aucune (stateless) | RabbitMQ ; HTTP interne vers connector et workflow |
| run-service | Historique des exécutions, statut par node, flux temps réel | runs, run\_steps | consomme `run.*` ; sert le web et le mobile |

Infrastructure : PostgreSQL (une base et un utilisateur SQL par service), RabbitMQ, Mailpit en développement, Nginx pour le client web, un conteneur de build Android.

Deux règles tiennent l'ensemble : aucun service ne lit la base d'un autre, et tout ce qui déclenche du travail passe par RabbitMQ. Pour une petite équipe, run-service peut être fusionné dans workflow-service au MVP sans changer les contrats (mêmes queues, mêmes endpoints).

## Authentification et JWKS

auth-service est le seul émetteur de jetons. Tous les autres services les vérifient localement avec la clé publique publiée sur `/.well-known/jwks.json` : aucun appel à auth-service n'est nécessaire par requête.

### Jetons

| Jeton | Format | Durée | Audience | Usage |
| --- | --- | --- | --- | --- |
| Access utilisateur | JWT signé EdDSA (Ed25519), en-tête `kid` | 15 min | `area-api` | web et mobile vers la gateway et les services |
| Refresh | opaque, haché en base, rotation à chaque usage, détection de réutilisation | 30 jours | auth-service | renouveler l'access token |
| Service | JWT, grant `client_credentials` | 5 min | service cible, ex. `connector-service` | appels internes, porte un `scope` |

Claims utilisateur : `iss`, `sub` (userId), `aud`, `exp`, `iat`, `jti`, `roles`. Claims de service : `sub = svc:worker`, `scope = credentials:read workflows:read`.

### Vérification dans chaque service

1. Lire le `kid` dans l'en-tête du JWT.
2. Chercher la clé dans le cache JWKS (TTL 10 min). Si le `kid` est inconnu, recharger le JWKS une fois, au plus une fois par minute.
3. Vérifier signature, `iss`, `aud` (= le service lui-même), `exp` avec 30 s de tolérance, puis le `scope` exigé par la route.

Ce middleware vit dans une petite librairie partagée `area-auth-lib`, sans logique métier, pour ne pas le recoder dans chaque service.

### Rotation des clés

Une nouvelle clé tous les 30 jours. L'ancienne reste dans le JWKS au moins la durée de vie maximale d'un jeton, puis est retirée. Les clés privées sont des secrets Docker et rien n'est stocké en base : le JWKS et les `kid` (empreinte RFC 7638) sont calculés au démarrage à partir des clés montées.

### Inter-services

Chaque service possède un `client_id` / `client_secret` (secret Docker) et obtient son jeton via `POST /internal/oauth/token` (contrat : `doc/api/internal/auth.openapi.yaml`), mis en cache jusqu'à une minute avant expiration. Quand le Worker agit pour un utilisateur absent (hook), il n'a pas de jeton utilisateur : il présente son jeton de service et passe `userId` et `connectionId`. connector-service vérifie le scope `credentials:read` et que la connexion appartient bien à ce userId. Alternative écartée pour le MVP : mTLS entre services, plus lourd à outiller (à garder en ADR).

### Login local et OIDC

- Local : mot de passe haché en Argon2id, confirmation par lien email (jeton à usage unique, 24 h), ralentissement progressif après échecs.
- OIDC : auth-service est relying party (authorization code + PKCE, `state`, `nonce`) vers un provider OIDC comme Google ou Microsoft. GitHub ne fait que de l'OAuth2, il reste un Service, pas un fournisseur d'identité OIDC.
- Liaison des identités : table `accounts (user_id, provider, provider_account_id)`, une ligne par moyen de connexion, `(provider, provider_account_id)` unique. Liaison automatique à un compte existant seulement si l'email est vérifié chez le provider et chez nous ; sinon liaison explicite depuis un compte connecté.
- Mobile : même flux, redirection vers un deep link `area://auth/callback`, PKCE obligatoire.

OIDC (qui est l'utilisateur) vit dans auth-service ; OAuth2 vers les Services (ce que l'application peut faire) vit dans connector-service. Un même provider, Google par exemple, peut apparaître des deux côtés avec des clients et des scopes distincts.

## Abstraction Node / Action

Toute Action, REAction et condition est une sous-classe de `Node<T, U>` : des `Input<T>[]` déclarés, des `Output<U>[]` déclarés, et `run(T[]): U[]`. Chaque classe est écrite une seule fois dans `area-nodes` ; le Worker l'exécute, les autres services n'en voient que la description générée (le catalogue).

### Contrat de base

```ts
// packages/area-nodes/src/core/node.ts
export type FieldType = 'string' | 'number' | 'boolean' | 'datetime' | 'url' | 'email' | 'object' | 'array';

/** Champ d'entrée déclaré : paramètre saisi dans le builder. */
export interface Input<T> {
  key: keyof T & string;
  type: FieldType;
  required: boolean;
  templatable: boolean;      // accepte {{ node_x.key }}
  secret?: boolean;          // masqué dans les logs et l'historique
  labelKey: string;          // clé i18n
}

/** Clé publiée : seule chose que les nodes suivants peuvent référencer. */
export interface Output<U> {
  key: keyof U & string;
  type: FieldType;
  labelKey: string;
}

export interface NodeMeta {
  type: string;              // identifiant stable, ex. 'github.create_issue'
  service: string;           // 'github'
  kind: 'trigger' | 'reaction' | 'condition';
  version: number;           // incrémenté si inputs ou outputs changent
  cardinality: 'one' | 'many';
  requires?: { connection: string; scopes: string[] };
}

export abstract class Node<T, U> {
  abstract readonly meta: NodeMeta;
  abstract readonly inputs: Input<T>[];
  abstract readonly outputs: Output<U>[];

  constructor(protected readonly ctx: NodeContext) {}

  /** Reçoit les items d'entrée résolus, renvoie les items publiés. */
  abstract run(items: T[]): Promise<U[]>;

  /** Optionnel : valeurs proposées pour un champ (ex. liste des dépôts). */
  options?(field: keyof T & string): Promise<{ value: string; label: string }[]>;
}
```

Le contexte est injecté à la construction, ce qui garde la signature `run(T[]): U[]` pure. Le Worker crée une instance par exécution de node.

```ts
export interface NodeContext {
  runId: string; nodeId: string; userId: string;
  itemIndex: number;                                 // rang de items[0] dans le run
  idempotencyKey(i: number): string;                 // `${runId}:${nodeId}:${itemIndex + i}`
  credentials: { accessToken(): Promise<string> };   // via connector-service
  http: SafeHttpClient;                              // timeouts, anti-SSRF
  log: Logger;                                       // runId et nodeId injectés
  signal: AbortSignal;                               // timeout du node
  triggerEvent?: TriggerEvent<unknown>;
}
```

### Sémantique des tableaux

- `T` est la forme d'un item d'entrée une fois les templates résolus ; `U` celle d'un item publié.
- `cardinality: 'one'` : `run` doit renvoyer exactement un `U` par `T`, dans le même ordre. C'est le cas de presque toutes les REActions.
- `cardinality: 'many'` : le moteur appelle `run([item])` item par item ; le résultat peut contenir 0 ou N items (ex. « lister les pièces jointes »). Chaque item produit garde ainsi un parent unique.
- Un tableau vide en sortie arrête la branche pour cet item, sans erreur.
- Une erreur est levée sous forme de `NodeError(code, message, { retryable })`, jamais renvoyée dans `U[]`.

### Trigger et condition, même contrat

```ts
export interface TriggerEvent<U> { key: string; occurredAt: string; data: U }

export abstract class TriggerNode<T, U> extends Node<T, U> {
  readonly pollIntervalSec: number = 60;
  /** Événements apparus depuis `cursor`, et le nouveau curseur. */
  abstract poll(config: T, cursor: string | null): Promise<{ events: TriggerEvent<U>[]; cursor: string }>;
  /** Optionnel : vérifie la signature du provider et normalise. */
  parseWebhook?(config: T, req: RawRequest): Promise<TriggerEvent<U>[]>;
  /** Dans un run, le trigger publie l'événement qui l'a déclenché. */
  async run(_items: T[]): Promise<U[]> {
    return [this.ctx.triggerEvent!.data as U];
  }
}

// Condition intégrée : un item in, un { result } out ; le moteur route selon result.
type CondIn = { left: unknown; operator: 'eq' | 'neq' | 'contains' | 'gt' | 'lt' | 'exists'; right?: unknown };
export class Condition extends Node<CondIn, { result: boolean }> { /* … */ }
```

### Exemple de REAction

```ts
type CreateIssueIn  = { repo: string; title: string; body: string };
type CreateIssueOut = { issueNumber: number; url: string };

export class GitHubCreateIssue extends Node<CreateIssueIn, CreateIssueOut> {
  readonly meta = { type: 'github.create_issue', service: 'github', kind: 'reaction',
    version: 1, cardinality: 'one', requires: { connection: 'github', scopes: ['repo'] } } as const;

  readonly inputs: Input<CreateIssueIn>[] = [
    { key: 'repo',  type: 'string', required: true,  templatable: false, labelKey: 'github.issue.repo' },
    { key: 'title', type: 'string', required: true,  templatable: true,  labelKey: 'github.issue.title' },
    { key: 'body',  type: 'string', required: false, templatable: true,  labelKey: 'github.issue.body' },
  ];
  readonly outputs: Output<CreateIssueOut>[] = [
    { key: 'issueNumber', type: 'number', labelKey: 'github.issue.number' },
    { key: 'url',         type: 'url',    labelKey: 'github.issue.url' },
  ];

  async run(items: CreateIssueIn[]): Promise<CreateIssueOut[]> {
    const token = await this.ctx.credentials.accessToken();
    const out: CreateIssueOut[] = [];
    for (const item of items) {
      const issue = await this.ctx.http.post(
        `https://api.github.com/repos/${item.repo}/issues`,
        { title: item.title, body: item.body }, { bearer: token });
      out.push({ issueNumber: issue.number, url: issue.html_url });
    }
    return out;
  }
}
```

### Registre et zéro duplication

```ts
export const registry = new NodeRegistry()
  .register(GitHubIssueOpened, GitHubCreateIssue, GmailSendMail, Condition /* … */);

const node = registry.create('github.create_issue', ctx);  // Worker uniquement
const out  = await node.run(items);
registry.toCatalog();                                      // JSON dérivé des mêmes classes
```

- `run`, `poll`, `parseWebhook` et `options` ne sont chargés que par le Worker.
- workflow-service et les clients ne consomment que le catalogue JSON (meta, inputs, outputs), généré et jamais réécrit à la main.
- hook-service ne connaît que `type`, `pollIntervalSec` et le `mode` de souscription ; il délègue poll et parsing webhook au Worker par message, après vérif HMAC sur la réception HTTP.
- Le schéma de validation des entrées (JSON Schema ou Zod) est dérivé des `Input<T>[]`, pas maintenu à part.
- Ajouter une REAction = une classe, une ligne dans le registre, ses clés i18n. C'est le cœur de HOWTOCONTRIBUTE.md.

Les exemples sont en TypeScript ; si l'équipe choisit un autre langage (ADR-001), le même contrat se transpose tel quel, et le catalogue JSON reste le pont entre langages.

## Moteur de workflow et données entre nodes

Un workflow est stocké comme un graphe générique (nodes + edges). Les règles du socle (une condition, non imbriquée, branches sans fusion) sont appliquées par le validateur : le modèle de données n'encode aucune limite, ni sur le nombre de réactions ni sur les conditions.

### Définition

```json
{
  "name": "Issue critique",
  "trigger": { "id": "trigger", "type": "github.issue_opened", "connectionId": "c_12",
               "config": { "repo": "acme/api" } },
  "nodes": [
    { "id": "node_1", "type": "discord.send_message", "connectionId": "c_7",
      "config": { "channelId": "123", "content": "Nouvelle issue : {{ trigger.title }}" } },
    { "id": "cond_1", "type": "core.condition",
      "config": { "left": "{{ trigger.labels }}", "operator": "contains", "right": "critical" } },
    { "id": "node_2", "type": "google.calendar_create_event", "connectionId": "c_3", "config": { } },
    { "id": "node_3", "type": "gmail.send_mail", "connectionId": "c_3", "config": { } }
  ],
  "edges": [
    { "from": "trigger", "to": "node_1" },
    { "from": "node_1",  "to": "cond_1" },
    { "from": "cond_1",  "to": "node_2", "branch": "true" },
    { "from": "node_2",  "to": "node_3" }
  ]
}
```

### Validation à l'enregistrement

Refus `422` avec une liste d'erreurs qui pointent chacune un `nodeId` et un champ.

1. Exactement un trigger de `kind: trigger` ; tous les `type` existent dans le catalogue actif.
2. Graphe connexe depuis le trigger, sans cycle ; chaque node a un seul prédécesseur (pas de fusion).
3. Un node non-condition a au plus un successeur. Une condition a au plus une arête `true` et une `false` ; une branche absente est valide et termine le run.
4. Au plus une condition, et aucune condition dans une branche.
5. `config` conforme aux `Input<T>[]` (requis, types) ; `connectionId` appartient à l'utilisateur et couvre `requires.scopes`.
6. Chaque `{{ x.key }}` : `x` est un ancêtre du node, et `key` figure dans les `Output<U>[]` de `x`. Toute autre référence est refusée.

### Templating

- Grammaire stricte `{{ <nodeId>.<key> }}`, analysée par un petit parser : ni expression, ni filtre, ni évaluation de code.
- Si un champ est entièrement une référence, la valeur typée passe telle quelle ; sinon substitution de chaîne.
- Valeur absente à l'exécution : input requis → le node échoue en `MISSING_VALUE`, non retryable ; input optionnel → chaîne vide. Règle unique, documentée, testée.
- Les références se résolvent dans la lignée de l'item courant : `{{ trigger.title }}` vise l'événement d'origine de cet item, `{{ node_1.messageId }}` l'item que `node_1` a produit pour lui.

### Exécution dans le Worker

1. Charger la version immuable du workflow (cache par `workflowId:version`).
2. Items initiaux = `[triggerEvent.data]` ; un run correspond à un événement.
3. Pour chaque node dans l'ordre : résoudre les templates pour chaque item → valider `T[]` → `node.run(T[])` avec timeout → rattacher chaque `U` à son item parent → publier `run.step.completed`.
4. Condition : chaque item suit la branche `true` ou `false` selon son `result` ; une branche sans item s'arrête.
5. Fin : `run.finished` avec `succeeded`, `failed` ou `cancelled`.

### Sémantique d'échec

- Une `NodeError` non retryable arrête le run ; les nodes suivants sont marqués `skipped`.
- Une erreur retryable relance le run avec backoff ; les nodes déjà `succeeded` ne sont jamais rejoués (checkpoint, section suivante).
- Chaque enregistrement crée une `workflow_version` immuable ; un run garde la version active au moment du déclenchement.

Exemple de workflow à quatre réactions pour la démo : issue GitHub critique → message Discord, condition sur le label, puis événement Google Calendar, email au responsable et carte Trello.

## Exécution asynchrone : RabbitMQ et Worker

Le Worker est stateless et se réplique à volonté : il consomme des jobs, exécute les nodes et publie des événements. Le résultat se récupère par run-service (historique et flux SSE), ou par réponse RPC directe pour les appels courts du builder.

### Topologie

| Exchange | Type | Routing key → queue | Producteur → consommateur | Contenu |
| --- | --- | --- | --- | --- |
| `area.jobs` | direct | `workflow.run` → `q.workflow.run` (quorum) | hook-service, workflow-service (test) → worker | runId, workflowId, version, userId, triggerEvent, mode |
| `area.jobs` | direct | `trigger.poll` → `q.trigger.poll` | hook-service → worker | subscriptionId, version, type, config, connectionId, cursor |
| `area.jobs` | direct | `trigger.webhook` → `q.trigger.webhook` | hook-service → worker | subscriptionId, requête brute |
| `area.jobs` | direct | `node.options` → `q.node.options` | workflow-service → worker (RPC) | type, field, connectionId |
| `area.events` | topic | `trigger.polled` | worker → hook-service | subscriptionId, version, events\[\], cursor |
| `area.events` | topic | `run.queued`, `run.started`, `run.step.started`, `run.step.completed`, `run.finished` (contrat : `doc/api/v0/run.asyncapi.yaml`) | producteur du `workflow.run` (`run.queued`), worker → run-service | runId, mode, nodeId, status, items publiés, erreur, horodatages |
| `area.events` | topic | `workflow.activated`, `workflow.deactivated` | workflow-service → hook-service | workflowId, version, trigger |
| `area.events` | topic | `catalog.announced` → `q.workflow.catalog` (quorum ; contrat : `doc/api/v0/catalog.asyncapi.yaml`) | worker → workflow-service | catalogue JSON, hash, traductions |
| `area.events` | topic | `connection.revoked`, `user.deleted` | connector, auth → tous | ids concernés |
| `area.retry`, `area.dlx` | direct | `q.retry.5s`, `q.retry.30s`, `q.retry.5m` sur `area.retry` ; `q.dead` et le retour vers chaque queue consommatrice sur `area.dlx` (voir « Retries et q.dead ») | tout consommateur → broker → consommateur d'origine | messages en attente ou abandonnés |

Enveloppe commune, décrite par un JSON Schema versionné dans `area-messaging` :

```json
{ "messageId": "0193…", "type": "workflow.run", "schemaVersion": 1,
  "occurredAt": "2026-11-29T10:00:00Z", "traceparent": "00-…", "attempt": 1, "data": { } }
```

### Garanties

- Publication : publisher confirms et transactional outbox dans hook-service et workflow-service. Le message est écrit en base dans la même transaction que l'état, puis relayé vers RabbitMQ.
- Consommation : ack manuel après publication des événements, `prefetch` de 10 par Worker (`WORKER_PREFETCH`), livraison at-least-once.
- Idempotence : `runId` unique (run-service ignore un doublon) ; le Worker dédoublonne les nodes sur `runId:nodeId`, et chaque node envoie au fournisseur une clé par item, `runId:nodeId:n` (`n` = rang de l'item dans le run), pour que deux items d'un même run ne se confondent pas. À la relivraison, le Worker lit le checkpoint (`GET /internal/runs/{runId}/checkpoint`) et saute les nodes déjà `succeeded` en réutilisant leurs items.
- Retries : erreur retryable → republication vers `q.retry.<délai>` avec `attempt + 1` (5 s, 30 s, 5 min) ; au-delà de trois tentatives → `q.dead` et run `failed`. Erreur non retryable → échec immédiat.

### Retries et q.dead

Topologie partagée : chaque service qui consomme la déclare au démarrage, de façon idempotente et **avec exactement ces arguments** (sinon RabbitMQ refuse la déclaration avec `PRECONDITION_FAILED`). Sur `area.retry` et `area.dlx`, la routing key est le nom de la queue visée.

| Exchange (direct, durable) | Queue (quorum) | Clé de binding | Arguments |
| --- | --- | --- | --- |
| `area.retry` | `q.retry.5s` | `q.retry.5s` | `x-message-ttl: 5000`, `x-dead-letter-exchange: area.dlx`, `x-dead-letter-strategy: at-least-once`, `x-overflow: reject-publish` |
| `area.retry` | `q.retry.30s` | `q.retry.30s` | idem, `x-message-ttl: 30000` |
| `area.retry` | `q.retry.5m` | `q.retry.5m` | idem, `x-message-ttl: 300000` |
| `area.dlx` | `q.dead` | `q.dead` | aucun |
| `area.dlx` | chaque queue consommatrice (ex. `q.run.events`) | son propre nom | ceux de la queue |

- Retry : le consommateur republie l'enveloppe, `attempt + 1`, sur `area.retry` avec la routing key `q.retry.<délai>` et l'en-tête `CC: ["<queue d'origine>"]`, attend le confirm, puis ack l'original. Le CC ne livre rien tout de suite : la queue d'origine n'est pas liée à `area.retry`. À l'expiration du TTL, le message part sur `area.dlx` avec toutes ses routing keys, CC compris (aucune `x-dead-letter-routing-key`), et revient donc dans la seule queue d'origine.
- Délai selon l'`attempt` reçu : 1 → `q.retry.5s`, 2 → `q.retry.30s`, 3 → `q.retry.5m`, au-delà → `q.dead`.
- Message invalide (JSON, enveloppe, `schemaVersion` ou `data` hors contrat) : publié sur `area.dlx` avec la clé `q.dead`, puis ack. Pas de nack avec requeue, qui reboucle sans délai.
- Timeouts : 30 s par node par défaut, 5 min par run.

### Récupérer le résultat

1. Persisté, le cas général : run-service consomme `run.*` et expose `GET /runs?workflowId=…`, `GET /runs/{runId}` (statut, steps, items publiés) et `GET /runs/{runId}/events` en SSE pour le suivi live, sur le web comme sur le mobile.
2. Test depuis le builder : `POST /workflows/{id}/test` publie un `workflow.run` en `mode: test` avec un événement d'exemple, puis renvoie `202 { runId }`. Le client suit `GET /runs/{runId}/events`. C'est le chemin de production, à une différence près : le Worker appelle `DryRun` au lieu de `run` sur chaque node, qui n'agit donc sur aucun provider et publie des valeurs plausibles de ses sorties.
3. RPC court : pour remplir un sélecteur du builder (ex. mes dépôts GitHub), workflow-service publie sur `node.options` avec `reply_to = amq.rabbitmq.reply-to` et un `correlation_id`, timeout 10 s. Le Worker appelle `node.options(field)` et répond sur la reply queue.

Le Worker appelle aussi deux services en HTTP interne, avec son jeton de service : connector-service pour obtenir un access token frais, workflow-service pour charger une version de workflow absente de son cache.

## Hooks : détection des Actions

hook-service décide quand regarder et ce qui est nouveau ; le Worker sait comment regarder. Un même événement ne déclenche jamais deux runs, grâce à une contrainte d'unicité sur `(subscription_id, event_key)`.

### Cycle de vie d'une souscription

- Workflow activé → `workflow.activated` → hook-service crée une `trigger_subscription` en statut `baseline`.
- Workflow désactivé ou supprimé → souscription supprimée. La ressource `webhook` reste chez AREA tant que l'utilisateur ne la supprime pas.
- Connexion révoquée ou `invalid_grant` → statut `paused_auth`, visible dans les clients.

### Polling

1. Le scheduler tourne chaque seconde : `SELECT … WHERE mode = 'poll' AND next_poll_at <= now() AND status IN ('baseline', 'active') FOR UPDATE SKIP LOCKED LIMIT 100`. Plusieurs instances peuvent tourner sans double poll.
2. Il publie `trigger.poll` et fixe `next_poll_at = now + intervalle + 10 % de jitter`.
3. Le Worker appelle `poll(config, cursor)` et publie `trigger.polled { events, cursor }`.
4. hook-service, dans une seule transaction : `INSERT INTO seen_events … ON CONFLICT DO NOTHING`, puis pour chaque ligne réellement insérée un `workflow.run` dans l'outbox, puis mise à jour du curseur.
5. Premier poll (`baseline`) : le curseur et les clés sont enregistrés sans déclencher de run, puis la souscription passe `active`. L'historique antérieur à l'activation n'est jamais rejoué.

### Identifier un événement

- `event_key` est fourni par le TriggerNode à partir d'un identifiant du provider : id du message Gmail, `issueId:opened` pour GitHub, `fileId:version` pour Drive.
- Le curseur est opaque et propre au node : `historyId`, horodatage `since`, ETag.
- `seen_events` est purgé après 30 jours ; au-delà, le curseur suffit à ne pas revoir un événement.
- Trigger horaire (`core.schedule`, « une échéance approche ») : même mécanique, `event_key` = l'horodatage planifié.

### Webhooks

L'utilisateur crée une ressource `webhook` (`POST /api/v1/webhooks`, source `github`, `linear` ou `custom`) et reçoit une URL `POST /hooks/{webhookId}`. Le secret HMAC est chiffré au repos (`HOOK_ENCRYPTION_KEY`) ; sans secret enregistré, toute réception répond **401** sans écrire en base.

Réception (`ADR 0011`) :

1. La gateway transmet le corps brut à hook-service, qui **vérifie la signature** (GitHub `X-Hub-Signature-256`, Linear `Linear-Signature` + fraîcheur du `webhookTimestamp`, custom `X-Area-Signature-256`) avant toute écriture. Signature absente ou invalide → **401**, outbox vide.
2. Les appels `ping` GitHub répondent **200** sans exemple ni job.
3. Sinon, dans une transaction : `last_received_at`, remplacement de l'exemple `(webhook_id, event)` dans `webhook_samples`, puis un job `trigger.webhook` par souscription **active** en `mode = webhook` qui référence ce `webhookId` et appartient au même utilisateur. Seuls les en-têtes normalisés `X-Area-Event` et `X-Area-Delivery` accompagnent le corps vers le Worker.
4. Le Worker exécute `webhook.received` (`ParseWebhook` : parse JSON uniquement, pas de HMAC) et publie `trigger.polled` ; la déduplication et les `workflow.run` suivent le même chemin que le polling (`cursor` vide).

Les triggers GitHub / Linear en polling restent inchangés ; les webhooks les complètent.

### Échecs

Polls en échec consécutifs → backoff exponentiel de l'intervalle, plafonné à 1 h, compteur `consecutive_failures` remis à zéro au premier succès. L'état de chaque souscription est exposé avec le workflow, pour que le mobile montre pourquoi un workflow ne se déclenche plus.

## Persistance et modèle de données

PostgreSQL, une base et un utilisateur SQL par service sur la même instance. JSONB pour les définitions et les items publiés ; colonnes typées pour tout ce qui est filtré ou contraint.

| Service | Table | Colonnes clés | Contraintes et index |
| --- | --- | --- | --- |
| auth | users | id (UUIDv7), email, email\_verified\_at, locale, created\_at | email unique (insensible à la casse) |
| auth | accounts | user\_id, provider (local, google, microsoft), provider\_account\_id, email, password\_hash | unique (user\_id, provider), unique (provider, provider\_account\_id) ; password\_hash si local, provider\_account\_id sinon |
| auth | refresh\_tokens | id, user\_id, token\_hash, family\_id, expires\_at, revoked\_at | index token\_hash |
| auth | service\_clients | client\_id, secret\_hash, allowed\_scopes |  |
| connector | connections | id, user\_id, service, provider\_account\_id, scopes, access\_token\_enc, refresh\_token\_enc, expires\_at, status | unique (user\_id, service, provider\_account\_id) |
| workflow | workflows | id, user\_id, name, active\_version, enabled, status (ready, needs\_update), created\_at | index user\_id |
| workflow | workflow\_versions | workflow\_id, version, definition (jsonb), catalog\_hash, created\_at | PK (workflow\_id, version), immuable |
| workflow | catalog\_snapshots | catalog\_hash, catalog (jsonb), translations (jsonb), announced\_at, received\_at | PK catalog\_hash, index announced\_at desc (le plus récemment annoncé est servi) |
| hook | trigger\_subscriptions | id, workflow\_id, version, user\_id, trigger\_type, config, connection\_id, mode (`poll`, `webhook`), interval\_sec, next\_poll\_at, cursor, status, consecutive\_failures | index (status, next\_poll\_at) |
| hook | webhooks | id, user\_id, name, source, secret\_enc, created\_at, last\_received\_at | secret chiffré AES-256-GCM, AAD = webhook id |
| hook | webhook\_samples | webhook\_id, event, body, received\_at | PK (webhook\_id, event) |
| hook | seen\_events | subscription\_id, event\_key, seen\_at | PK (subscription\_id, event\_key) |
| hook, workflow | outbox | id, exchange, routing\_key, payload, created\_at, sent\_at | index partiel sur sent\_at null |
| run | runs | id, workflow\_id, workflow\_version, user\_id, trigger\_event\_key, mode, status, error, created\_at, started\_at, finished\_at | index (user\_id, created\_at desc, id desc), index (workflow\_id, created\_at desc) ; finished\_at renseigné si et seulement si le statut est terminal |
| run | run\_steps | run\_id, node\_id, node\_type, position, status, attempt, items\_in (masqués), items\_out, truncated, error, started\_at, finished\_at | PK (run\_id, node\_id), index (run\_id, position) |

- Les tokens délégués sont chiffrés en AES-256-GCM avec une clé de données par enregistrement, elle-même chiffrée par une clé maître hors base (envelope encryption).
- Les champs déclarés `secret` dans les `Input<T>` sont masqués avant d'entrer dans run\_steps ; les items stockés sont tronqués au-delà d'une taille fixée par l'équipe.
- Suppression de compte : `user.deleted` est publié et chaque service purge ses propres données.
- Durée de rétention des runs et des seen\_events à fixer et documenter (30 jours proposés pour seen\_events).
- Migrations versionnées dans chaque service, exécutées au démarrage du conteneur.

## Catalogue, OpenAPI et gateway

Le catalogue est généré par le Worker depuis le registre `area-nodes` et annoncé à son démarrage ; workflow-service le stocke et le sert. Les clients construisent leurs formulaires à partir de lui, sans rien coder en dur.

### Endpoints de découverte

- `GET /about.json` : format historique AREA (heure serveur, services avec leurs actions et réactions).
- `GET /api/v1/catalog` : version riche, avec un ETag égal au hash.

```json
{
  "schemaVersion": "1.0",
  "catalogHash": "sha256:…",
  "services": [{
    "id": "github", "nameKey": "services.github.name",
    "auth": { "type": "oauth2", "scopes": ["repo"] },
    "nodes": [{
      "type": "github.create_issue", "kind": "reaction", "version": 1, "cardinality": "one",
      "descriptionKey": "github.create_issue.description",
      "inputs":  [{ "key": "repo", "type": "string", "required": true, "templatable": false, "hasOptions": true }],
      "outputs": [{ "key": "issueNumber", "type": "number" }, { "key": "url", "type": "url" }]
    }]
  }]
}
```

- Versionnage à trois niveaux : `schemaVersion` pour le format du catalogue, `version` par node pour son contrat d'entrées et de sorties, `catalogHash` pour le contenu. Un workflow garde le hash avec lequel il a été validé ; un changement incompatible d'un node marque les workflows concernés `needs_update`.
- Traductions : le catalogue ne porte que des clés ; `GET /api/v1/catalog/i18n/{locale}` sert les libellés, générés depuis `area-nodes`.

### API publique

| Préfixe `/api/v1` | Service | Exemples |
| --- | --- | --- |
| `/auth` | auth | `POST /register`, `POST /login`, `POST /refresh`, `GET /oidc/{provider}/start`, `GET /me` |
| `/connections` | connector | `GET /`, `POST /{service}/authorize`, `GET /{service}/callback`, `DELETE /{id}` |
| `/workflows` | workflow | CRUD, `POST /{id}/enable`, `POST /{id}/disable`, `POST /{id}/test`, `GET /{id}/nodes/{nodeId}/options/{field}` |
| `/catalog` | workflow | catalogue et traductions |
| `/runs` | run | `GET /?workflowId=`, `GET /{id}`, `GET /{id}/events` (SSE) |
| `/webhooks` | hook | CRUD des webhooks utilisateur, `GET /{id}/samples` |
| `/hooks` | hook | `POST /{webhookId}` réception provider (HMAC vérifié dans hook-service) |
| `/.well-known/jwks.json` | auth | clés publiques |

Les routes `/internal/*` ne sont jamais exposées par la gateway : réseau Docker interne et jeton de service obligatoires.

### OpenAPI

- Chaque service génère son OpenAPI 3.1 depuis le code ; la gateway sert une UI qui agrège les cinq specs sur `/api/docs`.
- Erreurs uniformes au format Problem Details (RFC 9457), décrites dans chaque spec.
- En CI, un test de contrat (Schemathesis ou équivalent) rejoue la spec contre la stack Compose : un écart fait échouer la contribution.
- Les clients web et Android génèrent leur code d'accès à l'API depuis la spec, ce qui la rend réellement contractuelle.

### Gateway

Traefik proposé : configuration par labels Docker, rate limiting et healthchecks intégrés. Elle peut pré-vérifier les JWT, mais chaque service les revérifie (défense en profondeur). Alternatives à comparer en ADR : Nginx, Kong.

## Déploiement, CI et observabilité

`docker compose up --build` démarre toute la stack : serveur sur `http://localhost:8080`, client web sur `http://localhost:8081`, APK Android téléchargeable sur `http://localhost:8081/client.apk`.

| Conteneur | Réplicas | Dépend de | Healthcheck |
| --- | --- | --- | --- |
| gateway (Traefik) | 1 | services publics | `/ping` |
| auth-service | 1 | postgres | `/health/ready` |
| connector-service | 1 | postgres, auth | `/health/ready` |
| workflow-service | 1 | postgres, rabbitmq, auth | `/health/ready` |
| hook-service | 1, ou N grâce à SKIP LOCKED | postgres, rabbitmq | `/health/ready` |
| worker | 2 par défaut, `WORKER_REPLICAS=N` ou `--scale worker=N` | rabbitmq, auth | `/health/ready` (connexion AMQP) |
| run-service | 1 | postgres, rabbitmq | `/health/ready` |
| postgres | 1 | — | `pg_isready` ; un script d'init crée une base par service |
| rabbitmq (management) | 1 | — | `rabbitmq-diagnostics ping` ; `definitions.json` déclare exchanges et queues |
| mailpit | 1, dev | — | — |
| client\_mobile | job | — | écrit l'APK dans un volume partagé |
| client\_web (Nginx) | 1 | client\_mobile, gateway | `/` |

`depends_on` avec `condition: service_healthy` partout ; secrets (clés de signature, client secrets, clé maître) en secrets Docker, jamais dans l'image.

### Organisation du dépôt

```
/services/{auth,connector,workflow,hook,worker,run}
/packages/area-nodes        Node, registre, implémentations des Services
/packages/area-auth-lib     vérification JWT/JWKS, jetons de service
/packages/area-messaging    enveloppe, schémas de messages, outbox, retry
/clients/{web,mobile}
/deploy/{compose,rabbitmq,postgres}
/docs/{adr,architecture,accessibility}
```

### CI

- À chaque contribution : lint, tests unitaires, build des images, `docker compose up`, tests de contrat OpenAPI, test de bout en bout d'un workflow.
- Le test de bout en bout s'appuie sur un Service `mock` dans `area-nodes` (trigger et réactions déterministes), pour ne pas dépendre d'un provider réel.
- Sur la branche principale : publication des images et déploiement sans étape manuelle.

### Observabilité

- OpenTelemetry : `traceparent` propagé dans les en-têtes HTTP et AMQP, donc un run forme une seule trace, du poll jusqu'à la dernière réaction.
- Logs JSON avec `runId`, `nodeId`, `subscriptionId`, sans secret.
- Métriques : profondeur des queues, durée des runs, taux d'échec par type de node, âge du plus vieux poll en retard.
- `/health/live` et `/health/ready` sur chaque service (base et broker vérifiés par ready).

## Plan de réalisation

Le MVP de la semaine 4 doit déjà faire tourner toute la chaîne (auth, OAuth2, hook, Worker, run) sur un seul Service ; le produit final élargit le catalogue sans toucher à l'architecture.

&#91;embedded content: feuille de route · 3 jalons\]

Répartition suggérée : un responsable par bloc (auth + connector, workflow + run, hook + worker, client web, client mobile). `area-nodes` est partagé : chacun y ajoute les nodes des Services qu'il porte.

### Features additionnelles cohérentes avec cette architecture

| Feature | Cat. | Ce que l'architecture apporte déjà |
| --- | --- | --- |
| ENG-ASYNC | 3 | Worker et RabbitMQ au cœur de l'exécution |
| SYS-OBS | 3 | traces bout en bout via `traceparent` HTTP et AMQP |
| ENG-RETRY | 2 | queues de retry, `idempotencyKey`, checkpoint par node |
| ENG-EXT | 2 | `area-nodes`, registre, catalogue généré |
| SEC-CRYPTO | 2 | envelope encryption des tokens délégués |
| SEC-SSRF | 2 | `SafeHttpClient` imposé dans `NodeContext` |
| SYS-HEALTH | 1 | `/health/live` et `/health/ready` partout |
| ENG-ADR | 1 | décisions listées dans la section suivante |

La règle est D ≥ 2M : pour une équipe de 4, 8 points, par exemple ENG-ASYNC, ENG-RETRY, SEC-CRYPTO et SYS-HEALTH. Les critères d'acceptation sont dans le document séparé du sujet, à relire avant de s'engager.

## Décisions à formaliser en ADR

Chaque choix de ce plan est une proposition à confirmer par une ADR, avec preuve (PoC ou mesure) ; les alternatives listées sont celles à comparer.

| ADR | Question | Proposition de ce plan | Alternatives |
| --- | --- | --- | --- |
| 001 | Langage et framework backend | TypeScript (NestJS ou Fastify) | Kotlin + Spring, Go |
| 002 | Algorithme de signature des JWT | EdDSA (Ed25519) | RS256, ES256 |
| 003 | Confiance entre services | JWT client\_credentials vérifiés par JWKS | mTLS, secret HMAC partagé |
| 004 | Où s'exécute le code des triggers | Worker, poll déclenché par message | hook-service importe `area-nodes` |
| 005 | Granularité des jobs | un message par run, avec checkpoint par node | un message par node |
| 006 | Source du catalogue | annoncé par le Worker au démarrage | fichier généré au build, lu par workflow-service |
| 007 | Modèle de workflow | graphe nodes + edges, règles dans le validateur | liste d'étapes avec branches imbriquées |
| 008 | Sémantique de `run(T[]): U[]` | `cardinality` one ou many, un run par événement | un run par lot d'événements |
| 009 | Valeur absente à l'exécution | requis → échec, optionnel → chaîne vide | toujours vide, valeur par défaut par champ |
| 010 | Branche vide d'une condition | valide, termine le run | refusée à l'enregistrement |
| 011 | Liaison des identités OIDC | automatique si email vérifié des deux côtés | toujours explicite |
| 012 | Gateway | Traefik | Nginx, Kong |
| 013 | Isolation des données | une base par service, une instance PostgreSQL | schémas partagés, une instance par service |

Questions ouvertes : la taille de l'équipe (M) fixe le nombre de Services et d'Actions/REActions à livrer ; les critères d'acceptation des features additionnelles sont dans un document séparé que ce plan n'a pas consulté.
