# ADR 0010 : Client mobile en Expo (React Native + TypeScript) au lieu de Kotlin Multiplatform

- **Date** : 2026-12-14
- **Statut** : Proposé
- **Décideurs** : skl1017 (proposition), ryn-ouer, Valtyyy, aludnier
- **Ticket** : #242 (T232), story #79 (US22)
- **Remplace** : ADR 0006

## Pourquoi un ADR

L'ADR 0006 a retenu Kotlin Multiplatform + Compose. Il écartait React Native au nom d'un choix d'équipe : utiliser deux langages différents pour le web et le mobile. Cet ADR revient sur ce choix. La stack mobile décide du build de l'APK dans Docker Compose, de l'accessibilité et de la vitesse à laquelle on livre le barème S sur les deux clients. Une fois le client écrit, en changer veut dire le réécrire.

## Contexte

- **Le client mobile n'est pas commencé.** `frontend/mobile` ne contient qu'un README. Changer de stack ne coûte presque rien aujourd'hui ; après M3, ce serait une réécriture.
- **Le client web existe** en React + TypeScript (ADR 0007). Il utilise des types générés depuis OpenAPI (`openapi-typescript`), `openapi-fetch`, TanStack Query, react-hook-form + zod et i18next. L'équipe les pratique déjà.
- **Le périmètre mobile est petit.** Le mobile se connecte, connecte les services, liste les workflows, les active ou les désactive, et montre les runs. Le builder reste web uniquement. Cela représente une dizaine d'écrans de formulaires et de listes, sans besoin de performance native.
- **Le barème n'a aucune marge.** Les 5 services doivent être disponibles sur **les deux** clients. Chaque écran mobile en retard fait perdre un critère.
- **Le contrat prévoit déjà un client natif.** Les `redirectUri` acceptés incluent `area://auth/callback` (OIDC) et `area://connections/callback` (OAuth2 des services).
- **L'APK doit être produite par `docker compose up`** et servie sur `http://localhost:8081/client.apk`.

## Alternatives considérées

### A. Garder Kotlin Multiplatform (ADR 0006) (rejeté)

Il faudrait apprendre Kotlin, Gradle, Ktor, Koin, kotlinx.serialization et un générateur OpenAPI Kotlin, tout ça pour une dizaine d'écrans. Rien ne serait partagé avec le web : les modèles, la gestion des erreurs `problem+json`, les clés i18n et la logique de session seraient écrits deux fois. KMP gardait iOS ouvert, mais iOS n'est qu'un bonus et Expo le couvre aussi. Rejeté pour ce projet : le gain d'apprentissage ne compense pas le risque sur le barème S.

### B. React Native sans Expo (CLI nue) (rejeté)

Même langage, mais il faut configurer soi-même le projet Android, les deep links, le stockage sécurisé et le flux OAuth. Expo fournit ces briques et génère le projet natif à la demande (`expo prebuild`). Rejeté : plus de configuration native pour le même résultat.

### C. Capacitor : le client web dans une WebView (rejeté)

C'est la réutilisation maximale. Mais l'interface web est pensée pour le bureau et contient le builder. L'adapter au tactile coûte autant que d'écrire les écrans mobiles, et les deux clients deviendraient un seul produit déguisé. Rejeté.

### D. Flutter (rejeté)

Mêmes raisons que dans l'ADR 0006 : Dart est un langage de plus, sans lien avec le reste de la stack.

### E. Expo (React Native + TypeScript) (retenu)

Décrit ci-dessous.

## Décision

| Élément                           | Choix                                                                                                                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Langage                           | TypeScript (strict)                                                                                                                                                                  |
| Framework                         | Expo (React Native), cible Android ; iOS reste possible                                                                                                                              |
| Navigation                        | Expo Router (routes par fichiers, deep links `area://`)                                                                                                                              |
| Contrat et réseau                 | types générés depuis `doc/api/v0/*.openapi.yaml` par `openapi-typescript`, appels avec `openapi-fetch`, comme sur le web                                                             |
| État serveur                      | TanStack Query (cache, invalidation, polling des runs)                                                                                                                               |
| Formulaires                       | react-hook-form + zod                                                                                                                                                                |
| i18n                              | i18next + react-i18next, langue de l'appareil via `expo-localization` (FR / EN)                                                                                                      |
| Login OIDC et OAuth2 des services | `expo-auth-session` + `expo-web-browser` : navigateur système, PKCE, retour sur `area://auth/callback` et `area://connections/callback`                                              |
| Jetons                            | `expo-secure-store` (Android Keystore), jamais en stockage simple                                                                                                                    |
| Adresse du serveur                | saisie par l'utilisateur et persistée localement                                                                                                                                     |
| Temps réel                        | polling avec TanStack Query, comme la page web des runs. React Native n'a pas `EventSource` : le SSE passera par une bibliothèque dédiée quand il sera demandé                       |
| APK                               | `expo prebuild` puis `./gradlew assembleRelease` dans une image Docker (Node, JDK, SDK Android), sans dépendre du cloud EAS. L'APK est copiée dans le volume servi par le client web |

### Pourquoi Expo

- **Un seul langage côté clients.** Les quatre membres connaissent déjà TypeScript et React grâce au web. N'importe qui peut prendre un ticket mobile, la review est commune et on ne dépend pas d'une seule personne.
- **Mêmes outils que le web.** Génération du client OpenAPI, requêtes, formulaires, validation, i18n : seuls les composants d'interface changent. Les règles déjà écrites pour le web (erreurs `problem+json`, rafraîchissement de session, clés i18n) se transposent sans traduction de langage.
- **Les briques difficiles sont fournies.** OAuth avec PKCE dans le navigateur système, deep links, stockage sécurisé et langue de l'appareil sont des modules Expo maintenus. Avec KMP, il aurait fallu les écrire en `expect/actual`.
- **Boucle de développement courte.** Rechargement à chaud, test sur un téléphone en scannant un QR code, sans Android Studio pour développer.
- **Accessibilité.** Les composants React Native exposent leurs propriétés d'accessibilité (`accessibilityLabel`, `accessibilityRole`, `accessibilityState`) à TalkBack. L'audit WCAG AA (T174) reste à faire, comme avec Compose.
- **iOS reste possible.** Le même code vise iOS. EAS Build peut produire l'app iOS sans Mac, avec un compte développeur Apple.

## Conséquences acceptées

**Positives**

- Le mobile démarre avec des outils que l'équipe connaît déjà : moins de risque sur le barème S.
- Des types, des schémas zod et des clés i18n pourront être partagés entre `frontend/web` et `frontend/mobile`, si un paquet commun s'avère utile.
- Les deep links `area://` déjà prévus dans le contrat sont utilisés tels quels.

**Négatives (assumées)**

- **On revient sur le choix d'équipe « deux langages »** : le mobile n'apporte plus d'apprentissage de Kotlin. L'équipe doit l'accepter en relisant cet ADR.
- **Le build de l'APK dans Docker est 2 à 3 fois plus lourd qu'avec Kotlin** : le NDK et le C++ de React Native s'ajoutent au JDK, au SDK et à Gradle. Le spike a mesuré ≈ 6,7 Go avant d'être interrompu, contre ≈ 3 Go estimés pour une app Kotlin. On ne reconstruira l'APK que si elle manque, ou on la construira en CI et sur le serveur de déploiement ; une tâche dédiée est à planifier.
- **Dépendance aux versions du SDK Expo** : une montée de version touche tous les modules d'un coup. On fixe la version et on monte de version volontairement.
- **Pas de SSE natif** : polling d'abord, puis une bibliothèque `EventSource` si le temps réel est exigé sur mobile.
- **Spike `doc/spikes/expo-mobile/`** : le client généré depuis OpenAPI et l'écran fonctionnent avec les outils du web. L'APK dans Docker n'est **pas encore prouvée** (build interrompu, machine saturée), et le login OIDC par `area://auth/callback` reste à faire. Un build complet sur une machine moins chargée reste nécessaire avant d'accepter cet ADR. Le spike `doc/spikes/kmp-mobile/` reste comme trace de la décision précédente.
- **Tickets à renommer** si la décision est acceptée : epic #50, T163 (#138), T164 (#152), T167 (#153), T166 (#174), T165 (#189) et T174 (#190) parlent encore de KMP ou d'Android natif.
