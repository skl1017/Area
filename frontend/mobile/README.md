# Client mobile

Client Expo (React Native + TypeScript) de l'ADR 0010. La base de navigation (onglets, routes protégées, splash) et les écrans workflows / runs / connexion / inscription sont en place. Le builder reste web uniquement.

Expo SDK 58, React Native 0.88, Expo Router, NativeWind 4 (Tailwind 3), react-native-reusables, TanStack Query, i18next.

## Lancer

Prérequis : Node 22.13 ou plus, la stack démarrée (`make up` à la racine) et un émulateur Android ou un téléphone avec Expo Go.

```sh
cd frontend
npm install                 # un seul lockfile pour shared, web et mobile
npm start -w mobile         # génère les types de l'API puis lance Metro ; « a » ouvre l'émulateur
```

L'adresse du gateway vient de `EXPO_PUBLIC_API_URL` (copier `.env.example` en `.env`). Par défaut `http://10.0.2.2`, c'est-à-dire la machine hôte vue de l'émulateur ; sur un téléphone, mettre l'adresse LAN de la machine. La valeur est incluse dans le bundle : relancer avec `npm start -w mobile -- --clear` après un changement, et ne jamais y mettre de secret.

## APK

```sh
docker compose up --build   # toute la stack, APK sur http://localhost:8081/client.apk
make apk                    # l'APK seule, quand la stack tourne déjà (`make dev` ne la construit pas)
```

`Dockerfile` lance `expo prebuild` puis `./gradlew assembleRelease`, et une image nginx sert le résultat ; la gateway route `/client.apk` vers elle.

- **Installer** : ouvrir `http://<adresse LAN>:8081/client.apk` sur le téléphone, ou `http://<adresse LAN>/client.apk` avec `make dev`. Régler ensuite l'adresse du serveur dans l'application : `http://<adresse LAN>`.
- **Émulateur sur PC** : `ANDROID_ABI=x86_64 make apk`. Par défaut, l'APK ne contient que `arm64-v8a`.
- **Reconstruction** : seulement si `frontend/mobile`, `frontend/shared`, `doc/api/v0` ou les dépendances changent ; sinon le cache Docker suffit (0,5 s).
- **Réglages** (`.env` à la racine) : `ANDROID_ABI`, `APK_BUILD_CPUS` (6 par défaut, à baisser si la machine sature), `MOBILE_API_URL` (adresse du serveur par défaut).

Mesuré le 28/12/2026 (12 cœurs dont 6 utilisés, 16 Go de RAM) : compilation en 7 min avec le SDK et les dépendances Gradle déjà en cache ; APK de 34 Mo ; environ 6 Go de cache Docker (SDK et NDK 2,6 Go, Gradle 1,9 Go, npm 1 Go, JDK 0,3 Go). Le premier build télécharge en plus tout cela : compter au moins 20 min, selon le réseau.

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

## Authentification

- **E-mail et mot de passe** : `src/app/login.tsx` et `src/app/register.tsx`. Le lien de l'e-mail de confirmation ouvre le **client web** (`WEB_URL`), qui confirme l'adresse ; l'utilisateur revient ensuite se connecter dans l'application. Une connexion refusée avec `EMAIL_NOT_VERIFIED` propose de renvoyer l'e-mail.
- **Google** : `src/features/auth/oidc.ts` (logique, testée sans Expo) et `google-login.ts` (branchement sur Expo). L'application garde le `state` et le verifier PKCE dans `expo-secure-store`, ouvre `/start` dans le navigateur système, puis le lien `area://auth/callback` ouvre `src/app/auth/callback.tsx`, qui vérifie le `state` et échange le code.
- `expo-auth-session` n'est pas utilisé : `@area/shared` fait déjà le PKCE, et une route Expo Router reçoit le retour même si Android a arrêté l'application pendant que le navigateur était devant.
- **Tester Google** : il faut un serveur avec `AUTH_GOOGLE_CLIENT_ID` et `AUTH_GOOGLE_CLIENT_SECRET`, et dont `AUTH_PUBLIC_URL` est joignable depuis le téléphone. Google refuse les adresses IP privées comme adresse de retour : le plus simple est de viser le staging depuis « Adresse du serveur ».

## Ce qui reste

- **Workflows** : création et modification restent sur le client web (le builder est web uniquement) ; le mobile liste, active, désactive et montre les runs (`src/app/(app)/`).
- **App Link** : remplacer `area://auth/callback` par une adresse `https` vérifiée. Tant que ce n'est pas fait, le risque décrit dans `backend/authentification/auth.md` (« le deep link `area://` ») reste accepté.
- **Connexions** aux services : `authorizeConnection`, retour sur `area://connections/callback`.
- **Adresse du serveur** : onglet Réglages et route `/server` avant connexion (`src/features/settings/server-settings.tsx`).
- **Langue** : elle suit l'appareil au démarrage ; pas de sélecteur.
- **Icônes et splash screen** : encore ceux d'Expo par défaut.
- **Signature de l'APK** : clé de debug d'Expo, suffisante pour une installation directe, pas pour le Play Store.
- **Accessibilité** : passe TalkBack sur les écrans (WCAG AA).

Les retours `area://` ne fonctionnent pas dans Expo Go : il faut un development build (`npx expo run:android`). HTTP en clair est autorisé pour Android (`expo-build-properties`) afin de joindre une stack locale ; à retirer pour un serveur en HTTPS.

Navigation : `Stack.Protected`, splash natif via `session.ready` (`src/auth/session-splash.ts`), adresse serveur lue avec TanStack Query (`mobileKeys.serverUrl`), focus app via `focusManager` dans `src/lib/query-client.ts`, onglets sous `src/app/(app)/(tabs)/`.

## À savoir

- **React est fixé à 19.3.0** (version imposée par Expo) dans `mobile`, `web` et `shared`, pour n'en avoir qu'une copie dans le workspace : monter les trois ensemble.
- **TypeScript** reste en 5.9 (`openapi-typescript` n'accepte pas la 6) ; `expo install --check` l'ignore.
