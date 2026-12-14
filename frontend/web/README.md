# Client web AREA

React + Vite + TypeScript (ADR 0007). TanStack Router (routes fichiers dans `src/routes/`), TanStack Query pour les données serveur, TanStack Form, TanStack Table, composants shadcn/ui (Radix + Tailwind v4), i18next en français et en anglais, client API généré depuis le contrat OpenAPI de `doc/api/v0`. Les conventions (couches, `features/`, tableaux, skeletons) sont dans `frontend/CLAUDE.md` et `frontend/.claude/rules/`.

Le client fait partie du workspace npm `frontend/` (un seul `package-lock.json`, à la racine de `frontend/`) avec `@area/shared` (`frontend/shared`) : client API, requêtes, session, schémas de formulaire, modèle des workflows et textes communs, partagés avec le client mobile. Ce paquet ne contient aucune UI ; le web n'y ajoute que ce qui dépend du navigateur (`localStorage`, `window`).

## Lancer

```sh
# Dans la stack complète, servi par la gateway sur http://localhost
make up   # depuis la racine du repo

# En développement (Node 24), sur http://localhost:8081, depuis frontend/
npm ci
npm run dev -w web
```

En développement, Vite redirige `/api`, `/about.json` et `/.well-known` vers la gateway (`API_PROXY_TARGET`, par défaut `http://localhost`). Dans la stack, la gateway Traefik route les API vers les services et tout le reste vers ce conteneur nginx. Le navigateur ne parle donc qu'à une seule origine.

## Scripts

Depuis `frontend/web` (ou depuis `frontend/` avec `-w web`) :

| Commande               | Rôle                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run generate`     | Génère `frontend/shared/src/api/generated/` depuis `doc/api/v0` et `src/routeTree.gen.ts` depuis `src/routes/` (lancé avant `dev`, `build`, `test` et `typecheck`) |
| `npm run typecheck`    | Vérifie les types                                                                                                                                                  |
| `npm run lint`         | Biome (règles recommandées + tout le groupe `a11y` ; `src/components/ui/` en est exempté)                                                                          |
| `npm run format:check` | Biome : formatage et tri des imports (`npm run format` corrige)                                                                                                    |
| `npm test`             | Vitest + Testing Library                                                                                                                                           |
| `npm run build`        | Build de production dans `dist/`                                                                                                                                   |

Depuis `frontend/`, `npm run typecheck`, `npm test`, `npm run lint`, `npm run format:check` et `npm run format` passent sur `shared`, `web` et `mobile` ; `npm run build` construit le web. `make lint-web` (racine du repo) lance `lint` et `format:check` dans Docker.

Un seul fichier de test : `npx vitest run src/features/auth/google-login.test.tsx` (depuis `frontend/web`), ou `npx vitest run -t "nom du test"`.

## Règles

- **Aucun type d'API écrit à la main** : ils viennent de `npm run generate` (`@area/shared/api/generated/*`, alias dans `@area/shared/api/types`). Si le contrat change, le client ne compile plus.
- **Aucune liste de services en dur** : tout vient du catalogue (`GET /api/v1/catalog`).
- **Chaque texte passe par i18next**, avec un fichier par fonctionnalité et par langue dans `src/locales/{fr,en}/` : `common.json` (clés de premier niveau : `app`, `nav`, `actions`…) puis `auth.json`, `connections.json`, `workflows.json`, `builder.json`, montés sous leur nom (`auth.*`…). Mêmes clés en français et en anglais (un test le vérifie). Les textes communs aux deux clients (`errors.*`, `auth.fields.*`, `workflowErrors.*`) sont dans `frontend/shared/src/i18n/`, fusionnés avec ceux du web dans `src/locales/index.ts`. Les clés sont typées : une clé absente ne compile pas.
- Les libellés du catalogue (services, actions, réactions, champs) viennent du serveur, `GET /api/v1/catalog/i18n/{locale}`, via `src/hooks/use-catalog-labels.ts` ; sans traduction, l'identifiant s'affiche.
- `<html lang>` suit la langue choisie, qui est gardée dans `localStorage` (`area.lang`), et le titre de l'onglet suit le titre de la page (`PageHeader`).

## Session

- Pages publiques : `/login`, `/register`, `/verify-email?token=…` (cible du lien de l'e-mail de confirmation).
- Après le login, l'**access token reste en mémoire** et le **refresh token va dans `localStorage`** (`area.refreshToken`), pour survivre à un rechargement ou à un nouvel onglet. Le contrat renvoie les jetons en JSON, sans cookie `HttpOnly` : un script injecté dans la page pourrait lire le refresh token. La protection repose donc sur l'absence d'injection HTML (React échappe tout, pas de `dangerouslySetInnerHTML`).
- La session vient de `@area/shared/session` ; `src/lib/session.ts` la branche sur `localStorage` et sur l'événement `storage` (synchronisation entre onglets). Elle rafraîchit l'access token 30 s avant son expiration, une seule fois même si plusieurs requêtes partent en même temps (le serveur considère la réutilisation d'un refresh token comme un vol). Un refresh refusé (401) ferme la session ; une panne réseau ou un 5xx la garde.
- Les clients `account` (`/api/v1/auth/me`), `connector`, `workflow` et `run` ajoutent `Authorization: Bearer …` ; un 401 sur une requête authentifiée ferme la session. Le client `auth` n'a pas ce middleware : ses routes publiques répondent 401 pour un mauvais mot de passe.
- Login Google (`src/features/auth/google-login.ts`) : PKCE et `state` générés dans le navigateur et gardés dans `sessionStorage` (`src/lib/oidc-pending.ts`), puis **navigation** vers `/api/v1/auth/oidc/google/start` (jamais un `fetch`, contrat `startOidcLogin`). `/auth/callback` vérifie le `state` et échange le code (`oidcCallbackQuery`, `src/api/auth.ts`).
- Une page qui demande un compte se place sous `src/routes/_authenticated/` : le `beforeLoad` de `_authenticated.tsx` renvoie vers `/login?next=<page>` sans session. Toute fin de session (déconnexion, autre onglet, 401) relance les gardes (`src/routes/__root.tsx`).

## Accessibilité (WCAG AA)

- Lien d'évitement, `<main>` focalisable, un `h1` par page, `aria-current` dans la navigation.
- Après une suppression (workflow, connexion), le focus va au titre de la page ou de la carte, puisque le bouton qui l'avait a disparu.
- Le builder offre un mode liste au clavier, à côté du graphe React Flow (desktop uniquement), dont les libellés et annonces sont traduits.
- Contrastes : texte en `--muted-foreground` et `--destructive` à 4,5:1, bords des contrôles et liens du graphe à 3:1 (`src/index.css`).
- Biome applique tout le groupe `a11y` hors `src/components/ui/` (code généré par shadcn, dont les textes `sr-only` passent quand même par i18next).
