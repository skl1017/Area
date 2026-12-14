# Client mobile AREA

Expo (React Native + TypeScript), voir l'ADR 0010. Mêmes outils que le client web : client API généré depuis le contrat OpenAPI de `doc/api/v0` (`openapi-typescript` + `openapi-fetch`), TanStack Query, i18next en français et en anglais. Navigation par fichiers avec Expo Router (`src/app/`).

Le mobile liste, active ou désactive les workflows, montre les runs et connecte les services. Le builder reste web uniquement.

## Lancer

```sh
npm ci
npm start        # génère le client API, puis lance Metro : scanner le QR code avec Expo Go
```

Au premier lancement, l'app demande l'adresse du serveur, c'est-à-dire la gateway de la stack (`make up` à la racine) :

- émulateur Android : `http://10.0.2.2` (l'ordinateur vu depuis l'émulateur) ;
- téléphone : l'adresse IP de l'ordinateur sur le réseau local, par exemple `http://192.168.1.10`.

L'adresse n'est gardée que si un serveur AREA y répond sur `/about.json`.

L'APK servie par `docker compose` sur `http://localhost:8081/client.apk` fait l'objet de T233 (#246).

## Scripts

| Commande               | Rôle                                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| `npm run generate`     | Génère `src/api/generated/` depuis `doc/api/v0` (lancé avant `start`, `test` et `typecheck`) |
| `npm run typecheck`    | Vérifie les types                                                                            |
| `npm run lint`         | oxlint                                                                                       |
| `npm run format:check` | Prettier (même configuration que le web)                                                     |
| `npm test`             | Jest (`jest-expo`) + React Native Testing Library                                            |

## Organisation

| Chemin            | Contenu                                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------------------------- |
| `src/app/`        | Écrans (Expo Router) : `_layout.tsx` charge le serveur et la session, `server.tsx` demande l'adresse        |
| `src/api/`        | Clients générés (`client.ts` ajoute le jeton, `raw.ts` sans jeton) et erreurs `problem+json` (`problem.ts`) |
| `src/session/`    | Adresse du serveur (stockage local) et jetons (`expo-secure-store`)                                         |
| `src/components/` | Composants accessibles (bouton, champ avec libellé, aide et erreur annoncée)                                |
| `src/theme.ts`    | Tokens : couleurs (contraste AA), espacements, tailles, cible tactile de 48 dp                              |
| `src/locales/`    | Textes FR / EN                                                                                              |

## Règles

- Jamais de type de requête ou de réponse écrit à la main : `npm run generate`.
- Aucune valeur de style en dur dans un écran : tout passe par `src/theme.ts`.
- Aucun texte en dur : tout passe par `src/locales/`.
- Le refresh token reste dans `expo-secure-store`, jamais dans `AsyncStorage`. Changer de serveur ferme la session.
- Chaque élément interactif a un rôle et un libellé lus par TalkBack.

## Notes

- **TypeScript 5.9** au lieu de la version 6 attendue par Expo : `openapi-typescript` n'accepte que TypeScript 5. L'écart est exclu de `expo install --check` (`expo.install.exclude` dans `package.json`).
- Pas d'`EventSource` en React Native : le suivi des runs passera par du polling, comme la page web des runs.
