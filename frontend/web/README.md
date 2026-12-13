# Client web AREA

React + Vite + TypeScript (ADR 0007). TanStack Query pour les données serveur, React Router, i18next en français et en anglais, client API généré depuis le contrat OpenAPI de `doc/api/v0`.

## Lancer

```sh
# Dans la stack complète, servi par la gateway sur http://localhost
make up   # depuis la racine du repo

# En développement (Node 24), sur http://localhost:8081
npm ci
npm run dev
```

En développement, Vite redirige `/api`, `/about.json` et `/.well-known` vers la gateway (`API_PROXY_TARGET`, par défaut `http://localhost`). Dans la stack, la gateway Traefik route les API vers les services et tout le reste vers ce conteneur nginx. Le navigateur ne parle donc qu'à une seule origine.

## Scripts

| Commande               | Rôle                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| `npm run generate`     | Génère `src/api/generated/` depuis `doc/api/v0` (lancé avant `dev`, `build`, `test` et `typecheck`) |
| `npm run typecheck`    | Vérifie les types                                                                                   |
| `npm run lint`         | oxlint, avec les règles d'accessibilité `jsx-a11y`                                                  |
| `npm run format:check` | Prettier                                                                                            |
| `npm test`             | Vitest + Testing Library                                                                            |
| `npm run build`        | Build de production dans `dist/`                                                                    |

## Règles

- **Aucun type d'API écrit à la main** : ils viennent de `npm run generate`. Si le contrat change, le client ne compile plus.
- **Aucune liste de services en dur** : tout vient du catalogue (`GET /api/v1/catalog`).
- **Chaque texte passe par i18next**, avec la même clé dans `src/locales/fr.json` et `en.json` (un test le vérifie). Les clés sont typées : une clé absente ne compile pas.
- `<html lang>` suit la langue choisie, qui est gardée dans `localStorage` (`area.lang`).

## Session

- Pages publiques : `/login`, `/register`, `/verify-email?token=…` (cible du lien de l'e-mail de confirmation).
- Après le login, l'**access token reste en mémoire** et le **refresh token va dans `localStorage`** (`area.refreshToken`), pour survivre à un rechargement ou à un nouvel onglet. Le contrat renvoie les jetons en JSON, sans cookie `HttpOnly` : un script injecté dans la page pourrait lire le refresh token. La protection repose donc sur l'absence d'injection HTML (React échappe tout, pas de `dangerouslySetInnerHTML`).
- `src/auth/session.ts` rafraîchit l'access token 30 s avant son expiration, une seule fois même si plusieurs requêtes partent en même temps (le serveur considère la réutilisation d'un refresh token comme un vol). Un refresh refusé (401) ferme la session ; une panne réseau ou un 5xx la garde.
- Les clients `connector`, `workflow` et `run` ajoutent `Authorization: Bearer …` ; un 401 sur une requête authentifiée ferme la session. Le client `auth` n'a pas ce middleware : ses routes publiques répondent 401 pour un mauvais mot de passe.
- Une page qui demande un compte se place sous la route `AuthGuard` (`src/components/AuthGuard.tsx`) : sans session, elle renvoie vers `/login?next=<page>`.

## Runs

- `/runs` liste les runs de l'utilisateur, du plus récent au plus ancien, avec « Afficher plus » (curseur `nextCursor`). Les filtres sont dans l'URL (`?status=failed`, `?workflowId=…`) : une autre page peut renvoyer vers une liste filtrée.
- `/runs/:runId` montre le run et ses étapes dans l'ordre d'exécution, avec leurs entrées et sorties en JSON.
- Pas de SSE avant M3 : la liste est relue toutes les 5 s tant qu'un run n'est pas terminé, le détail toutes les 2 s. Juste après un test, le détail peut répondre 404 un court instant : la requête est retentée avec backoff.
