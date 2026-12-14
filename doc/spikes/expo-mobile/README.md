# Spike : client mobile en Expo

Preuve courte pour l'ADR 0010 : est-ce qu'un client Expo (React Native + TypeScript) réutilise les outils du web, et est-ce qu'il produit une APK dans Docker ? À comparer au spike `doc/spikes/kmp-mobile/`.

## Objectif

1. Un écran qui lit l'adresse du serveur, appelle `GET /about.json` avec le client **généré depuis le même contrat OpenAPI que le web** (`openapi-typescript` + `openapi-fetch` + TanStack Query) et liste les services.
2. Le schéma `area://` déclaré, pour les retours OIDC et OAuth2 (`area://auth/callback`, `area://connections/callback`).
3. Une APK de release autonome (bundle JS embarqué), construite dans Docker, sans le cloud Expo (EAS).

## Résultat

| Point                                    | Résultat                                                                                                                                                                                  |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Écran `about.json` avec le client généré | ✅ `npm run typecheck` passe : les types viennent de `doc/api/v0/workflow.openapi.yaml`, comme sur le web                                                                                 |
| Accessibilité de base                    | ✅ `accessibilityRole` (titre, bouton, alerte), champ relié à son libellé, cibles de 48 px                                                                                                |
| Schéma `area://`                         | ✅ déclaré dans `app.json` (`"scheme": "area"`). `expo prebuild` en fait un intent filter Android. Non vérifié dans une APK                                                               |
| APK dans Docker                          | ⚠️ **Interrompu**. Le premier build a dépassé ce que la machine de dev supportait (disque à 98 %, machine saturée) pendant la compilation Gradle. Il a été arrêté avant de produire l'APK |
| Login OIDC par `area://auth/callback`    | ❌ Pas fait : à couvrir par T164 si l'ADR est accepté                                                                                                                                     |

**Conclusion** : la partie code est validée. Le client mobile se branche sur le contrat avec les mêmes outils que le web, en une centaine de lignes. Le build de l'APK n'est **pas prouvé** et c'est le vrai coût d'Expo : il compile du C++ avec le NDK, ce que ne fait pas une app Kotlin.

## Mesures et estimations

« Mesuré » vient de ce spike ou du spike KMP. « Estimé » est un ordre de grandeur tiré de builds React Native et Android comparables, **pas mesuré ici**.

|                                             | Expo (ce spike)                                          | Spike KMP actuel                                         | Vrai client KMP + Compose                                               |
| ------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------- |
| Ce que contient le spike                    | écran réseau + client OpenAPI                            | « hello world » Android en vues XML (ni KMP, ni Compose) | —                                                                       |
| Fichiers écrits à la main                   | 5 (≈ 170 lignes) — mesuré                                | 42 fichiers suivis (template Android Studio) — mesuré    | —                                                                       |
| Outils à apprendre (équipe déjà sur le web) | Expo, composants React Native                            | Kotlin, Gradle, AGP                                      | + Compose, Ktor, Koin, kotlinx.serialization, générateur OpenAPI Kotlin |
| Image Docker de build                       | 1,24 Go — mesuré                                         | ≈ 1,5 Go (JDK 25 + SDK 37) — estimé                      | idem                                                                    |
| SDK Android (+ NDK pour Expo)               | 2,73 Go — mesuré                                         | ≈ 1 Go (pas de NDK) — estimé                             | ≈ 1 Go — estimé                                                         |
| Cache Gradle                                | 2,70 Go au moment de l'arrêt — mesuré                    | ≈ 0,5–1 Go — estimé                                      | ≈ 1–1,5 Go — estimé                                                     |
| Disque total du premier build               | ≈ 6,7 Go avant l'arrêt — mesuré ; ≈ 7–8 Go fini — estimé | ≈ 3 Go — estimé                                          | ≈ 3,5–4 Go — estimé                                                     |
| Premier build (sans cache)                  | > 10 min, interrompu ; ≈ 15–25 min — estimé              | ≈ 5–8 min — estimé                                       | ≈ 8–12 min — estimé                                                     |
| Build suivant (avec cache)                  | ≈ 2–4 min — estimé                                       | < 1 min — estimé                                         | ≈ 1–2 min — estimé                                                      |
| Taille de l'APK (une ABI, arm64)            | ≈ 20–30 Mo — estimé                                      | ≈ 3–6 Mo — estimé                                        | ≈ 8–15 Mo — estimé                                                      |
| Développement sur téléphone                 | Expo Go + QR code, rechargement à chaud                  | Android Studio + émulateur ou câble                      | idem KMP                                                                |

## Ce que ça change pour la décision

- **Pour Expo** : le code du client est le même métier que le web (client généré, requêtes, formulaires, i18n). C'est l'argument principal de l'ADR 0010 et le spike le confirme.
- **Contre Expo** : le build de l'APK est **2 à 3 fois plus lourd** que celui d'une app Kotlin, en disque comme en temps, à cause du NDK et du C++ de React Native. Sur une machine de dev chargée, ce n'est pas tenable à chaque `docker compose up --build`.
- **Piste si l'ADR est accepté** :
  - ne construire l'APK que si elle manque, ou dans la CI et sur le serveur de déploiement, avec le cache Gradle en volume ;
  - une seule ABI (`arm64-v8a`), ce que le spike fait déjà.

  À trancher dans la tâche « APK dans Docker Compose ».

## Temps passé

≈ 45 min : création de l'app, client généré et écran (≈ 20 min), Docker (≈ 10 min), build interrompu et nettoyage (≈ 15 min).

## Rejouer

Code seul, sans Android :

```sh
cd doc/spikes/expo-mobile/app
npm ci
npm run typecheck        # génère src/generated/workflow.ts et vérifie les types
npx expo start           # puis scanner le QR code avec Expo Go
```

APK dans Docker (**prévoir ≈ 8 Go libres** et une machine peu chargée) :

```sh
cd doc/spikes/expo-mobile
LOCAL_UID=$(id -u) LOCAL_GID=$(id -g) docker compose run --build --rm apk-builder
# APK : out/client.apk
docker compose down --volumes --rmi local   # libère image, SDK et cache Gradle
```

## Ce qui a été pénible

- **Version de TypeScript** : le template Expo impose TypeScript 6, alors que `openapi-typescript` (le même outil que sur le web) n'accepte que TypeScript 5. Le spike s'aligne sur le web (`~5.9.3`) ; `expo install --check` le signale, sans bloquer.
- **Fichiers en trop dans le template** : `create-expo-app` ajoute `AGENTS.md`, `.claude/` et une `LICENSE`, retirés ici.
- **Poids du build Android** : le NDK et la compilation C++ de React Native ont saturé la machine. C'est la principale réserve sur Expo.
