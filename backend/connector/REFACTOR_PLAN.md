# Refonte du connector-service

## Suivi

- [ ] PR 1 : ADR 0010 sur Rust et les crates du connector-service
- [ ] PR 2 : tests d'intégration (axum-test, wiremock, sqlx::test) et job CI avec Postgres
- [ ] PR 3 : AppConfig + ProviderRegistry au démarrage, ServiceId, SecretString, variables USERINFO/REVOCATION (corrige le bug 404)
- [ ] PR 4 : ApiError + extracteurs AuthUser/WorkerCaller, enum ConnectionStatus, logs des erreurs, request-id, suppression du code mort
- [ ] PR 5 : vérification JWT avec jsonwebtoken, en gardant le cache JWKS
- [ ] PR 6 : remplacer SeaORM par sqlx (query_as!, dossier .sqlx/, SQLX_OFFLINE), needs_refresh remonté dans le service
- [ ] PR 7 : crate oauth2 avec un client HTTP maison pour GitHub, callback qui consomme le state une seule fois, helpers factorisés
- [ ] PR 8 : OpenAPI générée par utoipa, test de contrat face aux YAML de doc/api, route /openapi.json
- [ ] PR 9 : AsyncAPI connection.revoked, migration outbox, DELETE /connections, OutboxRelay avec lapin, câblage Compose et Dokploy

## Ce que le plan corrige

- **Bug 1** : un service non configuré renvoie 500 au lieu de 404, parce que [`oauth2/config.rs`](src/oauth2/config.rs) lit les URL avant le `CLIENT_ID`. Corrigé par la PR 3.
- **Bug 2** : un 403 sur les routes publiques a pour titre « Server error », car il manque la clé `FORBIDDEN` dans le `problem()` de [`routes/connections.rs`](src/routes/connections.rs). Corrigé par la PR 4.
- **Écart de contrat** : `DELETE /api/v1/connections/{connectionId}` est décrit dans [`connector.openapi.yaml`](../../doc/api/v0/connector.openapi.yaml) mais n'existe pas dans le code. Corrigé par la PR 9.
- **Code mort masqué** : `refresh_access_token` n'est jamais appelé, et le lint ne le voit pas parce que `main.rs` déclare `pub mod oauth2`. Corrigé par la PR 4.
- **Dette de structure** : la configuration est lue à 4 endroits avec 3 styles d'erreur, l'authentification et `problem()` sont dupliqués dans les routes, GitHub est codé en dur, et les erreurs 500 ne sont jamais loggées.

## Crates retenues

Versions stables vérifiées sur crates.io. La compatibilité avec axum 0.8 sera confirmée au moment du `cargo add`.

- `jsonwebtoken` 12, feature `rust_crypto` (pas `aws_lc_rs`, pour garder un build musl/Alpine simple) : `DecodingKey::from_jwk`, `Validation::new(Algorithm::EdDSA)`. Remplace environ 120 lignes de [`auth.rs`](src/auth.rs).
- `oauth2` 5, `default-features = false` avec `reqwest` et `rustls-tls` : PKCE, `CsrfToken`, refresh, révocation RFC 7009, et des types qui empêchent d'appeler un endpoint non configuré.
- `sqlx` 0.8 seul, la version déjà verrouillée (le passage en 0.9 se fera à part) : `query_as!` vérifié à la compilation, `#[sqlx::test]`, et on retire `sea-orm`.
- `utoipa` 6, `utoipa-axum` 0.3 et `utoipa-scalar` : la spec OpenAPI est générée depuis les handlers.
- `lapin` 4 : client AMQP pour le relais de l'outbox.
- `secrecy` 0.10 (`SecretString`, qui masque les secrets dans `Debug`) et `subtle` 2.6 (comparaison en temps constant, à la place de `constant_time_eq`).
- En dev uniquement : `wiremock` 0.6 (faux provider et faux JWKS) et `axum-test` (ou `tower::ServiceExt::oneshot`).

## Architecture cible

```mermaid
flowchart TD
    main --> AppConfig
    AppConfig --> ProviderRegistry
    main --> AppState
    AppState --> ProviderRegistry
    AppState --> OAuth2Service
    AppState --> Authenticator
    AppState --> PgPool
    Routes["routes (handlers fins)"] -->|"extracteurs AuthUser, WorkerCaller"| Authenticator
    Routes -->|"Result de T, ApiError"| OAuth2Service
    OAuth2Service --> Repos["repo (sqlx)"]
    OAuth2Service --> TokenCipher
    Repos --> PgPool
    OutboxRelay["outbox relay (tache tokio)"] --> PgPool
    OutboxRelay -->|lapin| RabbitMQ["area.events"]
```

Arborescence visée sous [`backend/connector/src`](src) :

- `config.rs`
- `error.rs` (contient `ApiError`)
- `extract.rs`
- `auth/`
- `oauth2/` (`registry.rs`, `service.rs`, `crypto.rs`, `refresh_locks.rs`)
- `db/repo/`
- `outbox/` (`relay.rs`, `envelope.rs`)
- `routes/`
- `openapi.rs`

## Découpage en PR

Chaque PR est courte, part de `main` et suit le template du repo. Les tests sont posés en premier pour verrouiller le comportement actuel avant de toucher à la structure.

### PR 1 : `docs(adr): add ADR 0010 on Rust for connector-service`

Fichier `doc/adr/0010-rust-for-connector.md`, avec date, statut, décideurs, contexte et alternatives (Go, TypeScript, SeaORM, flux OAuth2 et JWT écrits à la main), puis la décision sur les crates ci-dessus et ses conséquences (temps de compilation, données hors ligne de sqlx). Cela règle aussi le « non décidé » de `CLAUDE.md`.

### PR 2 : `test(connector): add integration test harness`

- Tests de routes avec `axum-test`, un faux JWKS et un faux endpoint `/token` via `wiremock`, et la base via `#[sqlx::test(migrations = "./migrations")]`.
- Scénarios couverts : authorize (200, 404, 422), callback (succès, `state` invalide, cookie absent, erreur du provider), access-token (refresh, `invalid_grant` qui passe en `paused_auth`), list.
- CI : nouveau job `connector-integration` dans [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml), avec `services: postgres:17` et `cargo test` lancé avec `DATABASE_URL`. L'étape `test` du `Dockerfile` reste réservée aux tests unitaires, puisqu'il n'y a pas de base pendant le build.

### PR 3 : `refactor(connector): load configuration once at startup`

- Les variables d'environnement ne sont plus lues que dans `config.rs`. `AppConfig::from_env() -> Result<AppConfig, ConfigError>` (avec `thiserror`) et seul `main` appelle `process::exit`.
- `ProviderRegistry` est construit au démarrage en parcourant les variables `OAUTH2_<S>_CLIENT_ID`. Une configuration incomplète bloque le démarrage, et un service absent répond 404, ce qui corrige le bug 1.
- Nouvelles variables optionnelles par provider : `USERINFO_URL`, `ACCOUNT_FIELD`, `REVOCATION_URL`. Elles suppriment le `if service_id != "github"` de [`oauth2/service.rs`](src/oauth2/service.rs).
- `ServiceId` devient un newtype validé (regex du contrat, 64 caractères maximum), et les secrets passent en `SecretString`.
- `AUTH_ISSUER` devient obligatoire hors `APP_ENV=development`.

```rust
pub struct ProviderRegistry(HashMap<ServiceId, ProviderConfig>);
impl ProviderRegistry {
    pub fn get(&self, id: &str) -> Result<&ProviderConfig, ApiError> {
        ServiceId::parse(id).ok().and_then(|id| self.0.get(&id))
            .ok_or(ApiError::ServiceNotFound)
    }
}
```

### PR 4 : `refactor(connector): centralize HTTP errors and auth extractors`

- `error.rs` : `enum ApiError` avec un seul tableau code, statut et titre, `impl IntoResponse` (RFC 9457, `application/problem+json`), `From<JwtError>`, `From<OAuth2Error>` et `From<sqlx::Error>`. Les erreurs 5xx sont loggées avec `tracing::error!(error = %e)`, sans jamais logger un token. Cela corrige le bug 2 et supprime les deux `problem()`.
- `extract.rs` : `AuthUser(Uuid)` et `WorkerCaller` implémentent `FromRequestParts<AppState>`. Les handlers renvoient `Result<Json<T>, ApiError>`.
- `enum ConnectionStatus { Active, PausedAuth }` remplace les chaînes `"active"` et `"paused_auth"`.
- `pub mod oauth2` devient `mod oauth2`, puis on supprime `refresh_access_token` et les commentaires faux (`repositories/`, commentaire de `expiry` mal placé).
- `tower-http` : ajout de `SetRequestIdLayer` et `PropagateRequestIdLayer`, plus `#[instrument(skip_all, fields(...))]` sur les méthodes du service.

```rust
impl FromRequestParts<AppState> for AuthUser {
    type Rejection = ApiError;
    async fn from_request_parts(p: &mut Parts, s: &AppState) -> Result<Self, ApiError> {
        let header = p.headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok());
        Ok(Self(s.auth.user_id(header).await?))
    }
}
```

### PR 5 : `refactor(connector): verify JWTs with jsonwebtoken`

- On garde le cache JWKS, le délai minimal entre deux téléchargements et le verrou de téléchargement unique, qui sont corrects.
- La vérification est remplacée par `decode::<Claims>(token, &DecodingKey::from_jwk(jwk)?, &validation)`, avec `validation.set_audience`, `set_issuer` et `set_required_spec_claims(&["exp", "sub", "aud", "iss"])`.
- Les tests existants (`development_bypass_*`, `service_token_*`) sont conservés, et on ajoute un test avec un token signé par une clé Ed25519 de test.

### PR 6 : `refactor(connector): replace SeaORM with sqlx`

- Les repositories gardent la même API publique, mais en `sqlx::query_as!` sur des structs `FromRow`, et on supprime `db/entities/`.
- Le repository renvoie `expires_at`. La règle `REFRESH_MARGIN` remonte dans le service, avec une fonction pure `needs_refresh(expires_at, now)` testée.
- `upsert` prend une struct `NewConnection` au lieu de 6 paramètres.
- Build hors ligne : on commite le dossier `.sqlx/` (généré par `cargo sqlx prepare`), on ajoute `ENV SQLX_OFFLINE=true` dans le [`Dockerfile`](Dockerfile), et la CI fait échouer la PR si `cargo sqlx prepare --check` diverge.

### PR 7 : `refactor(connector): use the oauth2 crate for provider flows`

- Un `BasicClient` est construit par provider dans le registre, avec un alias de type pour les états de configuration (`EndpointSet` / `EndpointNotSet`).
- GitHub renvoie ses erreurs avec un statut 200. On passe donc un client HTTP asynchrone maison à `request_async`, qui réécrit une réponse 200 contenant `error` en 400, ce qui permet de garder la détection `invalid_grant`. On normalise ensuite les scopes séparés par des virgules (le `parse_scopes` existant).
- Le callback est simplifié : le `state` est consommé une seule fois au début, puis on redirige avec une erreur ou on échange le code. On supprime `pending_redirect_uri`, `consume_state` et `take_redirect_uri`, et le cookie est désormais vérifié aussi sur le chemin d'erreur.
- Un `CreatedState` (struct) remplace le triplet renvoyé par `create_authorization_state`. On factorise aussi `random_token()`, `hash_state()` et `seal_tokens()`.
- `bind_browser` lit le schéma avec `Url::parse(..)?.scheme()` au lieu de `starts_with`.

### PR 8 : `feat(connector): generate OpenAPI from code with utoipa`

- `#[utoipa::path]` sur chaque handler et `ToSchema` sur les DTO. Deux documents : l'API publique (`ApiDoc`) et l'API interne (`InternalApiDoc`).
- Test de contrat : la spec générée est sérialisée en YAML et comparée à [`doc/api/v0/connector.openapi.yaml`](../../doc/api/v0/connector.openapi.yaml) et à [`doc/api/internal/connector.openapi.yaml`](../../doc/api/internal/connector.openapi.yaml). Le test échoue en cas d'écart, et `UPDATE_SPEC=1 cargo test` réécrit les fichiers.
- La spec est servie sur `/openapi.json`, branchée sur `/api/docs` de la même façon que pour `auth` (à aligner avec la config Traefik existante).

### PR 9 : `feat(connector): delete connections and publish connection.revoked`

Le contrat d'abord, comme l'exige `CLAUDE.md` :

- Nouveau fichier `doc/api/v0/connection.asyncapi.yaml` : exchange `area.events` (topic, durable), clé de routage `connection.revoked`, avec l'enveloppe commune (`messageId`, `type`, `schemaVersion`, `occurredAt`, `attempt`, `data`) déjà utilisée par [`envelope.go`](../../backend/hook/internal/messaging/envelope.go) et par le publisher de workflow.
- Le champ `data` contient `connectionId`, `userId` et `service`.

Implémentation :

- Migration `0005_outbox.sql`, au même schéma que l'outbox de workflow : `id uuid`, `exchange`, `routing_key`, `payload jsonb`, `created_at`, `sent_at`, plus un index partiel sur `sent_at IS NULL`.
- `DELETE /api/v1/connections/{connectionId}` : on lit la connexion de l'utilisateur, puis on révoque le token chez le provider s'il a un `REVOCATION_URL` (best effort : un échec est loggé mais ne bloque pas). Ensuite, dans une seule transaction, on supprime la ligne et on insère `connection.revoked` dans l'outbox. Réponse 204, ou 404 si la connexion n'existe pas ou appartient à un autre utilisateur.
- `OutboxRelay` est une tâche `tokio` lancée dans `main` et arrêtée proprement au shutdown. Toutes les secondes, il ouvre une transaction, prend un lot avec `SELECT ... FOR UPDATE SKIP LOCKED LIMIT 100`, publie via `lapin` avec les publisher confirms (messages persistants, `application/json`), puis marque `sent_at` dans la même transaction. Garantie at-least-once, sûre avec plusieurs réplicas.
- Compose : ajout de `AMQP_URL` et `depends_on: rabbitmq` dans [`backend/connector/docker-compose.yml`](docker-compose.yml), et la même chose dans `deploy/docker-compose.dokploy.yml`.
- Hors périmètre : le consommateur côté hook-service, qui doit passer les abonnements concernés en `paused_auth`. Il appartient à un autre service, donc on ouvre une issue au lieu de toucher à leur code.

```mermaid
sequenceDiagram
    participant Client
    participant Connector
    participant Provider
    participant DB as connector_db
    participant Relay as OutboxRelay
    participant MQ as area.events
    Client->>Connector: DELETE /api/v1/connections/id
    Connector->>Provider: revoke token (best effort)
    Connector->>DB: BEGIN; DELETE connection; INSERT outbox; COMMIT
    Connector-->>Client: 204
    Relay->>DB: SELECT pending FOR UPDATE SKIP LOCKED
    Relay->>MQ: publish connection.revoked (confirms)
    Relay->>DB: UPDATE sent_at; COMMIT
```

## Bonnes pratiques appliquées

- Configuration validée une seule fois au démarrage, et typée (newtypes, `SecretString`).
- Une seule frontière d'erreur HTTP (`ApiError` qui implémente `IntoResponse`) et des handlers fins grâce aux extracteurs.
- SQL vérifié à la compilation, avec un mode hors ligne en CI.
- Outbox transactionnelle avec `SKIP LOCKED` et publisher confirms, alignée sur workflow-service.
- Contrats générés depuis le code et un test qui casse dès qu'ils divergent.
- Tests d'intégration avec une vraie base Postgres et des providers simulés par `wiremock`.
