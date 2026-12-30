# Contrat OpenAPI v0 (MVP)

Contrat entre les clients (web, Android) et le serveur pour le jalon M2, issu de T040 (#126). Les responsables back implémentent ces specs, les clients génèrent leur code d'accès depuis elles.

| Fichier | Service | Tickets qui l'implémentent |
|---|---|---|
| [`v0/auth.openapi.yaml`](v0/auth.openapi.yaml) | auth-service | T032 (#142), T034 (#155), T041 (#177) |
| [`v0/connector.openapi.yaml`](v0/connector.openapi.yaml) | connector-service | T036 (#125), T038 (#156) |
| [`v0/workflow.openapi.yaml`](v0/workflow.openapi.yaml) | workflow-service | T044 (#144), T045 (#157), T046 (#158), T047 (#192), T049 (#203) |
| [`v0/run.openapi.yaml`](v0/run.openapi.yaml) | run-service | T048 (#159) |
| [`v0/hook.openapi.yaml`](v0/hook.openapi.yaml) | hook-service | T130 (#134) |
| [`v0/run.asyncapi.yaml`](v0/run.asyncapi.yaml) (événements `run.*`, AsyncAPI) | run-service (consommateur), Worker, hook-service, workflow-service | T042 (#127), T043 (#143) |
| [`v0/trigger.asyncapi.yaml`](v0/trigger.asyncapi.yaml) (`trigger.poll`, `trigger.webhook`, `trigger.polled`, AsyncAPI) | hook-service, Worker | T059 (#194), T130 (#134) |
| [`v0/catalog.asyncapi.yaml`](v0/catalog.asyncapi.yaml) (événement `catalog.announced`, AsyncAPI) | Worker (producteur), workflow-service (consommateur) | T055 (#178), T047 (#192) |
| [`v0/jobs.asyncapi.yaml`](v0/jobs.asyncapi.yaml) (job `workflow.run`, AsyncAPI) | workflow-service, hook-service (producteurs), Worker (consommateur) | T055 (#178), T059 (#194) |

**Règle du v0 : tout ce qui est dans la spec est livré au 16/12.** Ce qui vient après est listé plus bas, pas décrit à moitié : le test de contrat (T170) échouerait sur une route documentée mais absente.

## Endpoints

| Méthode et chemin | Auth | Rôle |
|---|---|---|
| `POST /api/v1/auth/register` | — | créer un compte, envoyer l'e-mail de confirmation |
| `POST /api/v1/auth/verify-email` | — | confirmer l'e-mail avec le jeton reçu |
| `POST /api/v1/auth/verify-email/resend` | — | renvoyer l'e-mail (toujours 202) |
| `POST /api/v1/auth/login` | — | login local → paire de jetons |
| `POST /api/v1/auth/refresh` | — | rotation du refresh token |
| `POST /api/v1/auth/logout` | — | révoquer la famille du refresh token |
| `GET /api/v1/auth/me` | Bearer | utilisateur courant |
| `GET /api/v1/auth/oidc/{provider}/start` | — | démarrer le login Google (navigation) |
| `GET /api/v1/auth/oidc/{provider}/callback` | — | retour du provider (pas appelé par les clients) |
| `POST /api/v1/auth/oidc/token` | — | échanger le code AREA contre une paire de jetons |
| `GET /.well-known/jwks.json` | — | clés publiques EdDSA |
| `GET /api/v1/connections` | Bearer | mes connexions |
| `POST /api/v1/connections/{service}/authorize` | Bearer | URL OAuth2 du provider |
| `GET /api/v1/connections/{service}/callback` | — | retour du provider (pas appelé par les clients) |
| `DELETE /api/v1/connections/{connectionId}` | Bearer | supprimer une connexion |
| `GET /about.json` | — | format imposé par le sujet |
| `GET /api/v1/catalog` | — | catalogue complet, ETag = `catalogHash` |
| `GET /api/v1/catalog/i18n/{locale}` | — | libellés FR / EN des clés du catalogue |
| `GET /api/v1/workflows` | Bearer | mes workflows (paginé) |
| `POST /api/v1/workflows` | Bearer | créer (version 1, désactivé) |
| `GET /api/v1/workflows/{workflowId}` | Bearer | lire la dernière version |
| `PUT /api/v1/workflows/{workflowId}` | Bearer | nouvelle version immuable |
| `DELETE /api/v1/workflows/{workflowId}` | Bearer | supprimer |
| `POST /api/v1/workflows/{workflowId}/enable` | Bearer | activer → `workflow.activated` |
| `POST /api/v1/workflows/{workflowId}/disable` | Bearer | désactiver → `workflow.deactivated` |
| `POST /api/v1/workflows/{workflowId}/test` | Bearer | lancer un run de test → `202 { runId }` |
| `GET /api/v1/runs` | Bearer | mes runs (paginé, filtres) |
| `GET /api/v1/runs/{runId}` | Bearer | un run, ses étapes, entrées et sorties |
| `GET /api/v1/webhooks` | Bearer | mes webhooks (paginé) |
| `POST /api/v1/webhooks` | Bearer | créer un webhook (`github`, `linear`, `custom`) |
| `PATCH /api/v1/webhooks/{webhookId}` | Bearer | renommer ou remplacer le secret |
| `DELETE /api/v1/webhooks/{webhookId}` | Bearer | supprimer (409 si workflow actif lié) |
| `GET /api/v1/webhooks/{webhookId}/samples` | Bearer | dernier corps reçu par type d'événement |
| `POST /hooks/{webhookId}` | — | réception provider (HMAC vérifié côté hook-service) |

## Conventions communes

Elles s'appliquent à toutes les specs, et à celles qui seront générées depuis le code.

- **Base** : tout passe par la gateway (`http://localhost`). Chemins complets dans les specs (`/api/v1/...`), pour que les quatre fichiers s'agrègent sans réécriture sur `/api/docs`.
- **Authentification** : `Authorization: Bearer <JWT>` (EdDSA, `kid`, audience `area-api`, 15 min). Chaque service vérifie le jeton avec le JWKS. Une ressource d'un autre utilisateur répond **404**, jamais 403, pour ne pas révéler qu'elle existe. Seule exception : un admin (claim `role: admin`, attribué en base dans auth-service) lit n'importe quel run avec `GET /runs/{runId}`.
- **Erreurs** : toujours `application/problem+json` (RFC 9457), avec deux extensions :
  - `code` (obligatoire, `UPPER_SNAKE`) : stable, c'est lui que les clients traduisent (`errors.<code>`). `title` et `detail` sont en anglais, pour les logs ;
  - `errors[]` : `{ location, code, message, nodeId?, value? }`, une entrée par champ fautif, toutes renvoyées d'un coup.
- **Statuts** : `400` jeton ou code invalide / expiré ; `401` non authentifié ; `404` absent ou pas à moi ; `409` conflit d'état (`EMAIL_TAKEN`, `WORKFLOW_NEEDS_UPDATE`) ; `422` requête invalide (`VALIDATION_FAILED` pour le schéma, `WORKFLOW_INVALID` pour les règles du moteur) ; `429` trop de tentatives. Chaque opération liste **explicitement** ses codes, sans réponse `default` (piège n° 1 du spike go-openapi).
- **Identifiants** : UUIDv7 en chaîne. Dates en RFC 3339, UTC.
- **Tableaux** : jamais `null`, toujours `[]` (piège n° 2 du spike). Un champ sans valeur vaut `null` s'il est dans `required`, sinon il est omis.
- **Entrée et sortie séparées** : `WorkflowInput` / `Workflow`, `RegisterInput` / `User`… Aucun `readOnly` dans un type d'entrée (piège n° 3 du spike).
- **Pagination** : `?limit=` (1–100, défaut 20) et `?cursor=` opaque ; réponse `{ items, nextCursor }`, `nextCursor: null` sur la dernière page.
- **Enums ouverts** : `FieldType` (qui a gagné `file`, une référence `{ ref, mimeType, size }` vers un objet stocké) et `auth.type` du catalogue gagneront des valeurs (Telegram). Les clients doivent tolérer une valeur inconnue : `enumUnknownDefaultCase=true` côté openapi-generator Kotlin, champ texte par défaut côté web.
- **Pas de liste de services côté client** : les services connectables et les nodes viennent de `GET /api/v1/catalog`.

## Les trois parcours à redirection

Le navigateur ne peut pas porter de Bearer pendant une navigation, d'où ces formes.

**Login Google (web et mobile, même flux)**

1. Le client génère `state` et un couple PKCE, puis navigue vers `GET /auth/oidc/google/start?redirectUri&state&codeChallenge&codeChallengeMethod=S256`.
2. auth-service fait son propre code flow + PKCE avec Google, puis redirige vers `redirectUri?code=<code AREA>&state=…` (ou `?error=…`).
3. Le client vérifie `state` et appelle `POST /auth/oidc/token { code, codeVerifier, redirectUri }`.

`redirectUri` autorisés : `http://localhost:8081/auth/callback`, `area://auth/callback`. Règle de liaison : décrite dans `oidcCallback`.

**Connexion d'un service (GitHub, Discord)**

1. `POST /connections/{service}/authorize { redirectUri }` avec le Bearer → `{ authorizationUrl }`.
2. Le client ouvre l'URL ; le provider revient sur `/connections/{service}/callback`, qui chiffre et stocke les jetons.
3. Redirection vers `redirectUri?status=connected&connectionId=…` (ou `status=error`).

**Test d'un workflow**

1. `POST /workflows/{id}/test` → `202 { runId }` avant que le run commence (ENG-ASYNC).
2. Le client interroge `GET /runs/{runId}` jusqu'à un statut final. Un 404 bref juste après le 202 est normal (l'événement n'a pas encore atteint run-service) : réessayer avec backoff.

## Hors v0 (prévu ensuite)

| Quoi | Quand |
|---|---|
| Login Microsoft (`provider = microsoft`) | après MVP |
| Valeurs proposées d'un champ (`hasOptions`, ex. mes dépôts) | v1 |
| Connexion Telegram (deep link), services Linear et Gmail | M3 |
| Liaison explicite d'une identité OIDC depuis un compte connecté | v1 |
| État de la souscription (`paused_auth`) affiché avec le workflow | v1 |
| Routes `/internal/*` (token délégué, version de workflow, checkpoint, `client_credentials`) | contrat interne séparé, jamais exposé ; voir [`internal/connector.openapi.yaml`](internal/connector.openapi.yaml), [`internal/auth.openapi.yaml`](internal/auth.openapi.yaml) et [`internal/workflow.openapi.yaml`](internal/workflow.openapi.yaml) |

## Comment le v0 devient le contrat vérifié

1. Chaque service génère sa spec depuis le code (huma en Go, ou l'équivalent du langage retenu).
2. En CI, `oasdiff breaking doc/api/v0/<service>.openapi.yaml <spec générée>` échoue si le code s'écarte du v0 de façon incompatible ; le test de contrat T170 rejoue la spec générée contre la stack Compose.
3. Modifier le contrat = une PR sur ce dossier, relue par les clients. Le v0 est figé au merge ; les ajouts compatibles passent en `0.2.0`, une rupture passe par `v1/`.

## Points à trancher en relecture

1. **Stockage du refresh token sur le web** : la v0 le renvoie dans le corps JSON (simple, identique au mobile). Alternative : cookie `HttpOnly; SameSite=Strict` pour le web, plus sûr face au XSS (ADR 0007), mais un second chemin dans auth-service.
2. **`409 EMAIL_TAKEN` à l'inscription** révèle qu'une adresse a un compte. Alternative : toujours `202` et un e-mail « vous avez déjà un compte ». La v0 garde le 409, plus simple pour l'UX du MVP.
3. ~~**Fenêtre de 404 après le test**~~ : tranché dans T042 (#127). `run.queued` est défini dans [`v0/run.asyncapi.yaml`](v0/run.asyncapi.yaml) et publié dans la même transaction d'outbox que le job `workflow.run`. Tant que les producteurs ne l'émettent pas, le 404 bref reste possible.
