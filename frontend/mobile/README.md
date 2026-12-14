# Client mobile

Client Expo (React Native + TypeScript) de l'ADR 0010. La base de navigation (onglets, routes protégées, splash) et les écrans workflows / runs / login local sont en place. Le builder reste web uniquement.

Expo SDK 58, React Native 0.88, Expo Router, NativeWind 4 (Tailwind 3), react-native-reusables, TanStack Query, i18next.

## Lancer

Prérequis : Node 22.13 ou plus, la stack démarrée (`make up` à la racine) et un émulateur Android ou un téléphone avec Expo Go.

```sh
cd frontend
npm install                 # un seul lockfile pour shared, web et mobile
npm start -w mobile         # génère les types de l'API puis lance Metro ; « a » ouvre l'émulateur
```

L'adresse du gateway vient de `EXPO_PUBLIC_API_URL` (copier `.env.example` en `.env`). Par défaut `http://10.0.2.2`, c'est-à-dire la machine hôte vue de l'émulateur ; sur un téléphone, mettre l'adresse LAN de la machine. La valeur est incluse dans le bundle : relancer avec `npm start -w mobile -- --clear` après un changement, et ne jamais y mettre de secret.

## Vérifier

```sh
npm run typecheck -w mobile
npm test -w mobile          # vitest, sur la logique sans React Native
npm run lint -w mobile      # Biome
npm run format:check -w mobile   # `npm run format -w mobile` pour corriger
cd mobile && npx expo export --platform android
```

Depuis `frontend/`, `npm run typecheck`, `npm test`, `npm run lint` et `npm run format:check` couvrent aussi `shared` et `web` ; `make lint-web` (racine du repo) les lance dans Docker.

## Organisation

```
src/app/              écrans (Expo Router, un fichier par route)
src/features/         UI propre à une ressource
src/components/ui/    composants react-native-reusables (Button, Text, Skeleton)
src/components/ui-kit/  composites partagés, dont les skeletons
src/api/              clients OpenAPI du mobile
src/auth/             session (expo-secure-store)
src/locales/          chaînes propres au mobile
```

Les règles de `frontend/CLAUDE.md` s'appliquent quand elles ont un sens sur mobile : TanStack Query pour toute lecture, TanStack Form pour les formulaires (l'ADR 0010 cite encore react-hook-form : à corriger avant de l'accepter), skeletons pour les chargements, pas de `any`.

Ajouter un composant : `npx @react-native-reusables/cli add <nom>` depuis `frontend/mobile`, puis vérifier les dépendances ajoutées (Tailwind reste en 3, `tailwind-merge` en 2). Un composant avec portail (dialog, popover…) demande aussi `<PortalHost />` de `@rn-primitives/portal` dans `src/app/_layout.tsx`.

## Réutiliser `@area/shared`

Toute la logique commune avec le web est dans `frontend/shared` : ne pas la réécrire, et ne jamais écrire un type d'API à la main.

| Besoin | Import |
|---|---|
| Lectures (`useQuery(xxxQueryOptions(api, …))`) et écritures | `@area/shared/api/{auth,catalog,connections,workflows,runs}` |
| Noms des types du contrat | `@area/shared/api/types` |
| Message d'une erreur : `t(errorKey(error))` | `@area/shared/api/problem` |
| Schémas zod des formulaires | `@area/shared/validation` |
| Modèle d'un workflow | `@area/shared/workflow` |
| Traductions communes | `@area/shared/i18n` (déjà fusionnées dans `src/i18n.ts`) |

`api` (`src/api/client.ts`) ajoute le jeton, le rafraîchit et ferme la session sur un 401. L'écran témoin `src/features/services/service-list.tsx` montre une lecture complète : requête, skeleton, erreur traduite.

## Ce qui reste

- **Workflows** : création et modification restent sur le client web (le builder est web uniquement) ; le mobile liste, active, désactive et montre les runs (`src/app/(app)/`).
- **Inscription** (`register`, `verifyEmail`) : le login e-mail et mot de passe est fait (`src/app/login.tsx`, routes protégées dans `src/app/_layout.tsx`).
- **OIDC** : `createPkce` (avec `expo-crypto`), `oidcStartUrl`, ouverture par `expo-web-browser` / `expo-auth-session`, retour sur `area://auth/callback`, puis `exchangeOidcCode`.
- **Connexions** aux services : `authorizeConnection`, retour sur `area://connections/callback`.
- **Adresse du serveur** : onglet Réglages et route `/server` avant connexion (`src/features/settings/server-settings.tsx`).
- **Langue** : elle suit l'appareil au démarrage ; pas de sélecteur.
- **APK dans Docker** (`http://localhost:8081/client.apk`) : `expo prebuild` puis Gradle, voir `doc/spikes/expo-mobile/` (prévoir environ 8 Go). Icônes et splash screen aussi.
- **Accessibilité** : passe TalkBack sur les écrans (WCAG AA).

Les retours `area://` ne fonctionnent pas dans Expo Go : il faut un development build (`npx expo install expo-dev-client` puis `npx expo run:android` depuis `frontend/mobile`). HTTP en clair est autorisé pour Android (`expo-build-properties`) afin de joindre une stack locale ; à retirer pour un serveur en HTTPS.

Navigation : `Stack.Protected`, splash natif via `session.ready` (`src/auth/session-splash.ts`), adresse serveur lue avec TanStack Query (`mobileKeys.serverUrl`), focus app via `focusManager` dans `src/lib/query-client.ts`, onglets sous `src/app/(app)/(tabs)/`.

## À savoir

- **React est fixé à 19.3.0** (version imposée par Expo) dans `mobile`, `web` et `shared`, pour n'en avoir qu'une copie dans le workspace : monter les trois ensemble.
- **TypeScript** reste en 5.9 (`openapi-typescript` n'accepte pas la 6) ; `expo install --check` l'ignore.
