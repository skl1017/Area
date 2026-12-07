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
