# auth-service — login OIDC (Google, Microsoft)

auth-service est un **broker d'identité** : il est client OIDC face à Google et Microsoft, et serveur d'autorisation face au web et au mobile. Les clients ne parlent jamais à ces fournisseurs. Ils reçoivent à la fin les mêmes jetons AREA qu'avec `POST /login`.

Deux échanges sont imbriqués, chacun avec son code à usage unique, son `state` et son PKCE. Le schéma prend Google pour exemple, Microsoft suit le même flux sur `/oidc/microsoft/…` :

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

Le scope demandé est `openid email profile`. Seuls `sub`, l'e-mail et ce qui dit s'il est vérifié sont lus. Les jetons du fournisseur ne sont pas conservés : l'accès aux API Google (Gmail…) passe par connector-service, avec un consentement à part.

## Règle de liaison

Au retour du fournisseur, auth-service décide à quel utilisateur AREA appartient l'identité (`resolveOidcUser`, `src/lib/accounts.ts`). Un utilisateur a une ligne `accounts` par moyen de connexion : `local`, `google`, `microsoft`.

| #   | Situation                                             | Résultat                                                           |
| --- | ----------------------------------------------------- | ------------------------------------------------------------------ |
| 1   | `(fournisseur, sub)` déjà lié                         | connexion, même si l'e-mail a changé chez le fournisseur           |
| 2   | e-mail non garanti par le fournisseur (voir plus bas) | `email_not_verified`                                               |
| 3   | un utilisateur AREA a cet e-mail **confirmé**         | l'identité lui est liée, puis connexion                            |
| 4   | un utilisateur AREA a cet e-mail **non confirmé**     | `account_link_required`                                            |
| 5   | aucun utilisateur avec cet e-mail                     | création, e-mail considéré comme confirmé, sans mot de passe local |

L'e-mail est comparé sans tenir compte de la casse. Un utilisateur a au plus une identité par fournisseur : une seconde identité Google pour le même e-mail donne `account_link_required`. Une identité Google et une identité Microsoft du même e-mail vérifié rejoignent le même utilisateur.

**Pourquoi le cas 4 refuse.** Sinon, un attaquant pourrait s'inscrire en local avec l'adresse de la victime, sans jamais la confirmer, et garder son mot de passe. Au premier login Google ou Microsoft de la victime, son identité serait liée à ce compte, et l'attaquant y aurait accès (_pre-account takeover_). La confirmation d'e-mail prouve que le compte appartient à qui reçoit les e-mails.

C'est la décision 011 de `doc/ARCHITECTURE.md` : liaison automatique seulement si l'e-mail est vérifié des deux côtés. La liaison explicite depuis un compte connecté, pour sortir du cas 4, n'est pas encore faite.

Deux premiers logins simultanés de la même personne (double clic, deux onglets) donnent un seul utilisateur : la contrainte d'unicité refuse le second, qui recommence la décision et tombe dans le cas 1.

## Quand l'e-mail est-il garanti ?

- **Google** : claim `email_verified` à `true`.
- **Microsoft** : il n'y a pas de `email_verified`, et l'administrateur d'un annuaire d'entreprise ou d'école peut donner à un compte n'importe quelle adresse (faille _nOAuth_). L'e-mail n'est donc garanti que pour un **compte personnel** (tenant `9188040d-6c67-4c5b-b112-36a304b66dad`) ou quand le claim **`xms_edov`** vaut `true` (l'annuaire possède le domaine de l'adresse). Sinon : `email_not_verified`.

Microsoft passe par le point d'accès multi-tenant `https://login.microsoftonline.com/common/v2.0`. `openid-client` vérifie que l'`iss` de chaque ID token correspond au tenant de son claim `tid`.

## Côté client (web T068, Android T164)

1. Générer `state` (16 à 128 caractères) et `codeVerifier` (43 à 128 caractères `[A-Za-z0-9._~-]`), les garder le temps du login.
2. **Naviguer** (pas `fetch`) vers `GET /api/v1/auth/oidc/{google|microsoft}/start` avec `redirectUri`, `state`, `codeChallenge = BASE64URL(SHA256(codeVerifier))` et `codeChallengeMethod=S256`. Sur Android : un Custom Tab.
3. Au retour sur `redirectUri` : vérifier que `state` est celui du départ, sinon abandonner.
4. `?code=…` : appeler `POST /api/v1/auth/oidc/token` avec `{ code, codeVerifier, redirectUri }` dans les 60 secondes. La réponse est un `TokenPair`, comme `/login`.
5. `?error=…` :

| `error`                 | Message à afficher                                                                           |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| `access_denied`         | l'utilisateur a refusé chez le fournisseur                                                   |
| `email_not_verified`    | adresse non garantie par le fournisseur                                                      |
| `account_link_required` | un compte existe déjà avec cet e-mail : se connecter par mot de passe et confirmer l'adresse |
| `server_error`          | réessayer plus tard                                                                          |

Réponses HTTP sans redirection : `404 PROVIDER_NOT_CONFIGURED` si le fournisseur n'est pas configuré sur ce serveur, `503 PROVIDER_UNAVAILABLE` si le fournisseur ne répond pas, `422 REDIRECT_URI_NOT_ALLOWED` si `redirectUri` n'est pas dans la liste blanche, `400 INVALID_STATE` au callback, `400 INVALID_GRANT` à l'échange (même réponse quelle que soit la cause).

## Risque accepté : le deep link `area://`

N'importe quelle app Android peut déclarer le schéma `area://`. Un attaquant qui en a installé une sur le téléphone de la victime peut lui envoyer un lien `/start` construit avec **son** `state` et **son** `codeChallenge`, et `redirectUri=area://auth/callback`. Si la victime est déjà connectée chez le fournisseur, la connexion se fait sans écran. Le code AREA part alors vers l'app de l'attaquant, qui l'échange avec son propre verifier : PKCE ne protège pas ce cas, puisque c'est l'attaquant qui a commencé le flux.

Lier `/start` au navigateur par un cookie n'y change rien : c'est le navigateur de la victime qui ouvre `/start` puis le callback, le cookie est présent des deux côtés.

La parade est un **Android App Link** : une `redirectUri` en `https://<domaine>/…`, que seule l'app AREA peut recevoir, parce que le domaine le déclare dans `/.well-known/assetlinks.json`. À faire avec le client Android (T164), puis retirer `area://auth/callback` de `OIDC_REDIRECT_URIS`. D'ici là, le risque est accepté : il demande une app malveillante installée sur le téléphone de la victime. Le web n'est pas concerné, son `redirectUri` est en `https`.

## Configuration

| Variable (`.env` racine / Dokploy)                         | Dans le conteneur                                | Rôle                                                                                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_GOOGLE_CLIENT_ID`, `AUTH_GOOGLE_CLIENT_SECRET`       | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`       | les deux ou aucun. Aucun : login Google désactivé (warning au démarrage). Un seul : le service refuse de démarrer                                  |
| `AUTH_MICROSOFT_CLIENT_ID`, `AUTH_MICROSOFT_CLIENT_SECRET` | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | idem pour Microsoft                                                                                                                                |
| `AUTH_OIDC_REDIRECT_URIS`                                  | `OIDC_REDIRECT_URIS`                             | liste blanche des `redirectUri` clients, séparées par des virgules, comparées exactement. Défaut : `${WEB_URL}/auth/callback,area://auth/callback` |

Dans la console Google (client OAuth « Application Web »), **Authorized redirect URIs** = le callback d'auth-service, c'est-à-dire `PUBLIC_URL` suivi de `/oidc/google/callback` :

| Environnement        | URI                                                      |
| -------------------- | -------------------------------------------------------- |
| `make dev` (gateway) | `http://localhost/api/v1/auth/oidc/google/callback`      |
| auth lancé avec Node | `http://localhost:8080/api/v1/auth/oidc/google/callback` |
| staging / prod       | `https://<domaine>/api/v1/auth/oidc/google/callback`     |

L'adresse du client web n'est **pas** à déclarer chez le fournisseur : elle va dans `OIDC_REDIRECT_URIS`.

Pour Microsoft, l'application est enregistrée dans Microsoft Entra (**App registrations**), tenant Epitech, sous le nom `AREA rayan-ouer`, client ID `ef0cb5f4-60ea-4c55-b432-ae85649a6d09` :

- comptes acceptés : tous les annuaires et les comptes personnels ;
- redirect URIs (plateforme Web) : les mêmes que ci-dessus, avec `/oidc/microsoft/callback` ;
- optional claims de l'ID token : `email` et `xms_edov` ;
- le secret expire le **10/12/2028** : à renouveler avant (`az ad app credential reset --id <client ID> --append`).

## Tests

`test/fake-oidc.ts` remplace Google ou Microsoft (avec l'issuer multi-tenant) en interceptant `fetch` : il sert la découverte, le JWKS et le token endpoint, et vérifie le secret, le PKCE et l'usage unique du code. Les tests tournent sans réseau ni compte chez les fournisseurs.
