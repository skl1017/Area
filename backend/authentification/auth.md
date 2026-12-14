# auth-service — login OIDC (Google)

auth-service est un **broker d'identité** : il est client OIDC face à Google, et serveur d'autorisation face au web et au mobile. Les clients ne parlent jamais à Google. Ils reçoivent à la fin les mêmes jetons AREA qu'avec `POST /login`.

Deux échanges sont imbriqués, chacun avec son code à usage unique, son `state` et son PKCE :

|               | client ↔ auth-service      | auth-service ↔ Google                       |
| ------------- | -------------------------- | ------------------------------------------- |
| Secret client | aucun : PKCE seul          | `client_secret` + PKCE                      |
| Résultat      | `TokenPair` AREA           | ID token (`sub`, `email`, `email_verified`) |
| Table         | `oidc_authorization_codes` | `oidc_login_requests`                       |

## Le flux

```mermaid
sequenceDiagram
  autonumber
  participant C as Client (web / Android)
  participant A as auth-service
  participant G as Google
  Note over C: state_c, verifier_c,<br/>challenge_c = SHA256(verifier_c)
  C->>A: GET /oidc/google/start?redirectUri&state=state_c&codeChallenge=challenge_c
  Note over A: redirectUri dans la liste blanche ?<br/>stocke state_a, nonce, verifier_a (10 min)
  A->>G: 302 page de login (state_a, nonce, SHA256(verifier_a))
  G->>A: 302 /oidc/google/callback?code=code_g&state=state_a
  Note over A: consomme state_a (usage unique)
  A-->>G: POST token : code_g + verifier_a + client_secret
  G-->>A: ID token
  Note over A: vérifie iss, aud, exp, nonce<br/>règle de liaison<br/>code_a (60 s, haché en base)
  A->>C: 302 redirectUri?code=code_a&state=state_c
  C-->>A: POST /oidc/token { code_a, verifier_c, redirectUri }
  A-->>C: 200 TokenPair
```

Flèches pleines : redirections dans le navigateur, visibles dans l'URL. Flèches pointillées : `POST` directs, jamais dans une URL. Les verifiers ne passent que par les `POST`.

Le scope demandé est `openid email profile`. Seuls `sub`, `email` et `email_verified` sont lus. Les jetons de Google ne sont pas conservés : l'accès aux API Google (Gmail…) passe par connector-service, avec un consentement à part.

## Règle de liaison

Au retour de Google, auth-service décide à quel utilisateur AREA appartient l'identité (`resolveOidcUser`, `src/lib/accounts.ts`). Un utilisateur a une ligne `accounts` par moyen de connexion : `local`, `google`, plus tard `microsoft`.

| #   | Situation                                         | Résultat                                                           |
| --- | ------------------------------------------------- | ------------------------------------------------------------------ |
| 1   | `(google, sub)` déjà lié                          | connexion, même si l'e-mail a changé chez Google                   |
| 2   | `email_verified` faux ou absent chez Google       | `email_not_verified`                                               |
| 3   | un utilisateur AREA a cet e-mail **confirmé**     | l'identité lui est liée, puis connexion                            |
| 4   | un utilisateur AREA a cet e-mail **non confirmé** | `account_link_required`                                            |
| 5   | aucun utilisateur avec cet e-mail                 | création, e-mail considéré comme confirmé, sans mot de passe local |

L'e-mail est comparé sans tenir compte de la casse. Un utilisateur a au plus une identité par fournisseur : une seconde identité Google pour le même e-mail donne `account_link_required`.

**Pourquoi le cas 4 refuse.** Sinon, un attaquant pourrait s'inscrire en local avec l'adresse de la victime, sans jamais la confirmer, et garder son mot de passe. Au premier login Google de la victime, son identité serait liée à ce compte, et l'attaquant y aurait accès (_pre-account takeover_). La confirmation d'e-mail prouve que le compte appartient à qui reçoit les e-mails.

C'est la décision 011 de `doc/ARCHITECTURE.md` : liaison automatique seulement si l'e-mail est vérifié des deux côtés. La liaison explicite depuis un compte connecté, pour sortir du cas 4, n'est pas encore faite.

Deux premiers logins simultanés de la même personne (double clic, deux onglets) donnent un seul utilisateur : la contrainte d'unicité refuse le second, qui recommence la décision et tombe dans le cas 1.

## Côté client (web T068, Android T164)

1. Générer `state` (16 à 128 caractères) et `codeVerifier` (43 à 128 caractères `[A-Za-z0-9._~-]`), les garder le temps du login.
2. **Naviguer** (pas `fetch`) vers `GET /api/v1/auth/oidc/google/start` avec `redirectUri`, `state`, `codeChallenge = BASE64URL(SHA256(codeVerifier))` et `codeChallengeMethod=S256`. Sur Android : un Custom Tab.
3. Au retour sur `redirectUri` : vérifier que `state` est celui du départ, sinon abandonner.
4. `?code=…` : appeler `POST /api/v1/auth/oidc/token` avec `{ code, codeVerifier, redirectUri }` dans les 60 secondes. La réponse est un `TokenPair`, comme `/login`.
5. `?error=…` :

| `error`                 | Message à afficher                                                                           |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| `access_denied`         | l'utilisateur a refusé chez Google                                                           |
| `email_not_verified`    | adresse non vérifiée chez Google                                                             |
| `account_link_required` | un compte existe déjà avec cet e-mail : se connecter par mot de passe et confirmer l'adresse |
| `server_error`          | réessayer plus tard                                                                          |

Réponses HTTP sans redirection : `404 PROVIDER_NOT_CONFIGURED` si Google n'est pas configuré sur ce serveur, `503 PROVIDER_UNAVAILABLE` si Google ne répond pas, `422 REDIRECT_URI_NOT_ALLOWED` si `redirectUri` n'est pas dans la liste blanche, `400 INVALID_STATE` au callback, `400 INVALID_GRANT` à l'échange (même réponse quelle que soit la cause).

## Risque accepté : le deep link `area://`

N'importe quelle app Android peut déclarer le schéma `area://`. Un attaquant qui en a installé une sur le téléphone de la victime peut lui envoyer un lien `/start` construit avec **son** `state` et **son** `codeChallenge`, et `redirectUri=area://auth/callback`. Si la victime est déjà connectée chez Google, la connexion se fait sans écran. Le code AREA part alors vers l'app de l'attaquant, qui l'échange avec son propre verifier : PKCE ne protège pas ce cas, puisque c'est l'attaquant qui a commencé le flux.

Lier `/start` au navigateur par un cookie n'y change rien : c'est le navigateur de la victime qui ouvre `/start` puis le callback, le cookie est présent des deux côtés.

La parade est un **Android App Link** : une `redirectUri` en `https://<domaine>/…`, que seule l'app AREA peut recevoir, parce que le domaine le déclare dans `/.well-known/assetlinks.json`. À faire avec le client Android (T164), puis retirer `area://auth/callback` de `OIDC_REDIRECT_URIS`. D'ici là, le risque est accepté : il demande une app malveillante installée sur le téléphone de la victime. Le web n'est pas concerné, son `redirectUri` est en `https`.

## Rôle et claim `role`

Chaque utilisateur a un rôle (`users.role`) : `user` par défaut, ou `admin`. Le jeton d'accès le porte dans le claim `role`, lu à chaque émission : un changement de rôle vaut dès le jeton suivant (15 min au plus). Les autres services ne lisent que ce claim. Aujourd'hui, seul run-service s'en sert : un admin lit n'importe quel run.

Aucune route ne change le rôle. Pour nommer un admin :

```sh
docker compose exec postgres psql -U postgres -d auth_db \
  -c "UPDATE users SET role = 'admin' WHERE lower(email) = lower('ada@example.com')"
```

## Jetons de service (`client_credentials`)

Le Worker agit sans utilisateur connecté (hooks), mais appelle les routes `/internal/*` des autres services, par exemple le token délégué de connector-service. Il s'authentifie donc en son propre nom, avec le grant OAuth2 `client_credentials` (RFC 6749 §4.4). Contrat : [`doc/api/internal/auth.openapi.yaml`](../../doc/api/internal/auth.openapi.yaml).

```
POST http://auth:8080/internal/oauth/token
Authorization: Basic base64(worker:<secret>)
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&audience=connector-service&scope=credentials:read
```

Réponse : `{ access_token, token_type: "Bearer", expires_in: 300, scope }`, sans refresh token. Le JWT est signé avec la même clé que les jetons utilisateur, donc vérifié avec le même JWKS : `sub = svc:worker`, `aud = connector-service`, `scope = credentials:read`.

- **Route interne** : montée sous `/internal`, hors de `PUBLIC_URL`. La gateway ne la route pas et elle n'est pas dans `/doc`.
- **Le secret n'est pas stocké** : auth-service ne connaît que son empreinte SHA-256 (`WORKER_CLIENT_SECRET_SHA256`). Il hache le secret reçu et compare en temps constant. Un secret aléatoire long n'a pas besoin d'Argon2id, réservé aux mots de passe humains.
- **Mêmes réponses pour tous les échecs d'identification** : `401 INVALID_CLIENT` (client inconnu, désactivé, mauvais secret, en-tête absent).
- **Droits** : ce que chaque client peut demander est fixé dans `src/lib/service-clients.ts`. Audience hors liste : `400 INVALID_TARGET` ; scope hors liste pour cette audience : `400 INVALID_SCOPE`.

| Client   | Audience            | Scopes             |
| -------- | ------------------- | ------------------ |
| `worker` | `connector-service` | `credentials:read` |
| `worker` | `workflow-service`  | `workflows:read`   |

Ajouter un client : une entrée dans `CLIENTS`, une variable `<CLIENT>_CLIENT_SECRET_SHA256` dans `src/lib/env.ts`, puis dans `.env.example`, Compose et Dokploy.

Générer un secret et son empreinte :

```sh
secret=$(openssl rand -base64 32)
printf %s "$secret" | sha256sum   # → WORKER_CLIENT_SECRET_SHA256 (auth-service)
echo "$secret"                    # → secret du Worker, jamais donné à auth-service
```

Côté Go, `golang.org/x/oauth2/clientcredentials` gère l'appel, le cache et le renouvellement avant expiration :

```go
cfg := clientcredentials.Config{
	ClientID:       "worker",
	ClientSecret:   secret,
	TokenURL:       "http://auth:8080/internal/oauth/token",
	Scopes:         []string{"credentials:read"},
	EndpointParams: url.Values{"audience": {"connector-service"}},
	AuthStyle:      oauth2.AuthStyleInHeader,
}
httpClient := cfg.Client(ctx) // ajoute Authorization: Bearer <jeton de service>
```

Un `Config` par audience : un jeton ne vaut que pour un service.

## Suppression de compte

`DELETE /api/v1/auth/me` supprime le compte tout de suite, sans délai de grâce. Le jeton d'accès doit dater d'un login de moins de 5 minutes (`iat`), sinon `403 REAUTH_REQUIRED` : le client refait se connecter l'utilisateur, en local ou via Google, puis rappelle la route.

- **Dans auth-service** : la ligne `users` est supprimée ; `accounts`, `refresh_tokens` et les jetons d'e-mail et OIDC suivent par cascade. Plus aucune session ne peut se rafraîchir.
- **Dans les autres services** : la même transaction écrit `user.deleted` dans la table `outbox`. Le relais (`src/lib/outbox-relay.ts`) le publie sur `area.events` avec confirmation du broker, puis marque la ligne envoyée (at-least-once). Chaque service purge ses données et garde l'id dans `deleted_users`. Contrat : [`doc/api/v0/user.asyncapi.yaml`](../../doc/api/v0/user.asyncapi.yaml).
- **Jetons déjà émis** : ils restent valides jusqu'à leur expiration (15 min). Les autres services les refusent une fois l'utilisateur purgé ; auth-service répond `401` sur une seconde suppression.
- **RabbitMQ en panne** : la suppression réussit quand même, l'événement attend dans `outbox` et part au retour du broker.

## Configuration

| Variable (`.env` racine / Dokploy)                        | Dans le conteneur                          | Rôle                                                                                                                                               |
| --------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_WORKER_CLIENT_SECRET_SHA256`                        | `WORKER_CLIENT_SECRET_SHA256`              | empreinte SHA-256 (hex) du secret du Worker. Vide : client désactivé (warning au démarrage). Mal formée : le service refuse de démarrer            |
| (construite depuis `RABBITMQ_USER` / `RABBITMQ_PASSWORD`) | `AMQP_URL`                                 | broker du relais d'outbox. Vide : les événements restent dans `outbox` (warning au démarrage)                                                      |
| `AUTH_GOOGLE_CLIENT_ID`, `AUTH_GOOGLE_CLIENT_SECRET`      | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | les deux ou aucun. Aucun : login Google désactivé (warning au démarrage). Un seul : le service refuse de démarrer                                  |
| `AUTH_OIDC_REDIRECT_URIS`                                 | `OIDC_REDIRECT_URIS`                       | liste blanche des `redirectUri` clients, séparées par des virgules, comparées exactement. Défaut : `${WEB_URL}/auth/callback,area://auth/callback` |

Dans la console Google (client OAuth « Application Web »), **Authorized redirect URIs** = le callback d'auth-service, c'est-à-dire `PUBLIC_URL` suivi de `/oidc/google/callback` :

| Environnement        | URI                                                      |
| -------------------- | -------------------------------------------------------- |
| `make dev` (gateway) | `http://localhost/api/v1/auth/oidc/google/callback`      |
| auth lancé avec Node | `http://localhost:8080/api/v1/auth/oidc/google/callback` |
| staging / prod       | `https://<domaine>/api/v1/auth/oidc/google/callback`     |

L'adresse du client web n'est **pas** à déclarer chez Google : elle va dans `OIDC_REDIRECT_URIS`.

## Tests

`test/fake-oidc.ts` remplace Google en interceptant `fetch` : il sert la découverte, le JWKS et le token endpoint, et vérifie le secret, le PKCE et l'usage unique du code. Les tests tournent sans réseau ni compte Google.
