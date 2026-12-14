# Client web AREA

React + Vite + TypeScript (ADR 0007). TanStack Query pour les données serveur, React Router, i18next en français et en anglais, client API généré depuis le contrat OpenAPI de `doc/api/v0`.

## Lancer

```sh
# Dans la stack complète, servi par la gateway sur http://localhost
make up   # depuis la racine du repo

# En développement (Node 24), sur http://localhost:8081
cd frontend && npm ci   # installe les workspaces web et shared
cd web && npm run dev
```

En développement, Vite redirige `/api`, `/about.json` et `/.well-known` vers la gateway (`API_PROXY_TARGET`, par défaut `http://localhost`). Dans la stack, la gateway Traefik route les API vers les services et tout le reste vers ce conteneur nginx. Le navigateur ne parle donc qu'à une seule origine.

## Scripts

| Commande               | Rôle                                                                                                       |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `npm run generate`     | Génère les types de `@area/shared` depuis `doc/api/v0` (lancé avant `dev`, `build`, `test` et `typecheck`) |
| `npm run typecheck`    | Vérifie les types                                                                                          |
| `npm run lint`         | oxlint, avec les règles d'accessibilité `jsx-a11y`                                                         |
| `npm run format:check` | Prettier                                                                                                   |
| `npm test`             | Vitest + Testing Library                                                                                   |
| `npm run build`        | Build de production dans `dist/`                                                                           |

## Règles

- **Aucun type d'API écrit à la main** : ils viennent de `npm run generate`, qui les génère dans `@area/shared` (`frontend/shared`). Si le contrat change, le client ne compile plus.
- **Le code sans interface vit dans `@area/shared`** : types générés, erreurs `problem+json`, schémas zod des formulaires d'auth, textes communs (`errors.*`, `auth.fields.*`) et logique de session. Il est partagé avec le client mobile.
- **Aucune liste de services en dur** : tout vient du catalogue (`GET /api/v1/catalog`).
- **Chaque texte passe par i18next**, avec la même clé dans `src/locales/fr.json` et `en.json`, ou dans les textes communs de `@area/shared` (un test le vérifie). Les clés sont typées : une clé absente ne compile pas.
- `<html lang>` suit la langue choisie, qui est gardée dans `localStorage` (`area.lang`).

## Session

- Pages publiques : `/login`, `/register`, `/verify-email?token=…` (cible du lien de l'e-mail de confirmation).
- Après le login, l'**access token reste en mémoire** et le **refresh token va dans `localStorage`** (`area.refreshToken`), pour survivre à un rechargement ou à un nouvel onglet. Le contrat renvoie les jetons en JSON, sans cookie `HttpOnly` : un script injecté dans la page pourrait lire le refresh token. La protection repose donc sur l'absence d'injection HTML (React échappe tout, pas de `dangerouslySetInnerHTML`).
- `src/auth/session.ts` branche la logique de `@area/shared/session` sur `localStorage`. Elle rafraîchit l'access token 30 s avant son expiration, une seule fois même si plusieurs requêtes partent en même temps (le serveur considère la réutilisation d'un refresh token comme un vol). Un refresh refusé (401) ferme la session ; une panne réseau ou un 5xx la garde.
- Les clients `connector`, `workflow` et `run` ajoutent `Authorization: Bearer …` ; un 401 sur une requête authentifiée ferme la session. Le client `auth` n'a pas ce middleware : ses routes publiques répondent 401 pour un mauvais mot de passe.
- Une page qui demande un compte se place sous la route `AuthGuard` (`src/components/AuthGuard.tsx`) : sans session, elle renvoie vers `/login?next=<page>`.
