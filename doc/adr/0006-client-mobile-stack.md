# ADR 0006 : Stack du client Android : Kotlin Multiplatform

- **Date** : 2026-12-01
- **Statut** : Remplacé par 0010 (proposé)
- **Décideurs** : rayan-ouer, Valtyyy, aludnier, skl1017
- **Détail** : `doc/spikes/kmp-mobile/` (spike KMP)

## Pourquoi un ADR

Le choix de la stack mobile conditionne le build de l'APK dans Docker Compose, l'accessibilité WCAG AA, l'i18n et le chemin vers un éventuel client iOS. Changer de langage après le MVP oblige à réécrire le client entier.

## Contexte

- Le serveur est en micro-services. Le client ne gère que la présentation et l'interaction ; le contrat avec le serveur est la description OpenAPI.
- Le mobile **liste, active/désactive et monitore** les workflows. Le builder est hors périmètre.
- L'exécution des workflows s'affiche en temps réel (le transport est décidé dans son propre ADR ; cet ADR ne le tranche pas).
- Le client respecte **WCAG AA** et propose **2 langues** sur le parcours principal.
- Il cible **Android**, avec une **adresse de serveur configurable**. Un client iOS est un bonus potentiel.
- L'APK doit être produit par Docker Compose.
- Choix d'équipe : le web et le mobile utilisent **deux langages différents** (le web est en TypeScript, ADR 0005).

## Alternatives considérées

- **Flutter** : bon outillage et iOS gratuit, mais Dart est un langage de plus à apprendre, sans lien avec le reste de la stack, et le rendu custom demande un effort sur les `Semantics` pour l'accessibilité. Rejeté.
- **Kotlin natif** : meilleur contrôle, mais Android uniquement : un client iOS demanderait un second code en Swift. Rejeté.
- **React Native, Capacitor** : même langage que le web, contraire au choix d'équipe. Rejetés.

## Décision

| Élément | Choix |
|---|---|
| Langage | Kotlin |
| Framework | Kotlin Multiplatform + Compose Multiplatform, cible Android au départ |
| Réseau et temps réel | Ktor client |
| Sérialisation | kotlinx.serialization |
| Injection | Koin |
| Contrat | client généré depuis OpenAPI (openapi-generator, générateur Kotlin multiplateforme) |
| i18n | ressources de chaînes Compose Multiplatform (FR/EN) |
| Configuration | adresse du serveur saisie par l'utilisateur et persistée localement |

### Pourquoi Kotlin

- C'est le langage officiel d'Android : accès direct aux API de la plateforme et à l'accessibilité native (TalkBack).
- Typage statique fort et null-safety, utiles pour consommer des réponses d'API générées.
- Coroutines et Flows : le monitoring d'un workflow se modélise comme un flux observé par l'UI ; Ktor gère SSE et WebSocket sans polyfill.
- Le build repose sur Gradle, plus simple à intégrer à Docker Compose et à la CI.

### Pourquoi KMP plutôt que Kotlin natif

- Le code est structuré en `commonMain` / `androidMain` : le **chemin vers iOS reste ouvert** sans réécriture, pour un coût limité tant qu'on reste sur Android.

### Extension : client iOS (potentiel, bonus)

- **Approche** : ajouter la cible iOS au module Compose Multiplatform. L'UI et la logique sont partagées ; seuls les points d'entrée et les services spécifiques (stockage sécurisé, deep links OAuth) sont écrits par plateforme (`expect/actual`).
- **Prérequis** : macOS + Xcode, compte développeur Apple pour l'installation sur appareil.
- **Hors Docker** : le build iOS ne peut pas être produit sous Linux. Il est documenté séparément et n'entre pas dans la reproductibilité exigée.
- **Préparation dès maintenant** : éviter les API Android dans `commonMain`, choisir des bibliothèques multiplateformes (Ktor, Koin, kotlinx.serialization, stockage de préférences compatible).
- **Déclencheur** : réévaluer au MVP si le socle commun est stable et si un membre dispose d'un Mac.
- **Plan B** : un client SwiftUI natif consommant le même OpenAPI, au prix d'un second code.

## Conséquences acceptées

**Positives**

- Accessibilité native Android via Compose.
- Réseau et temps réel couverts par Ktor, sans polyfill.
- Build Gradle standard, intégrable à la CI.
- Base de code prête pour une cible iOS.

**Négatives (assumées)**

- Écosystème KMP / Compose Multiplatform plus jeune : risque de bibliothèque manquante ou de comportement d'accessibilité à valider avec TalkBack.
- Le build dans Docker est lourd (JDK, SDK Android, cache Gradle) et obligatoire pour le sujet : une tâche dédiée est à planifier avant le MVP.
- HTTP en clair vers un serveur local autorisé **uniquement en debug**.
- Tokens dans un stockage sécurisé de la plateforme, pas en préférences simples.
- Aucun code partagé avec le client web : les modèles sont dupliqués, d'où l'importance de la génération depuis OpenAPI.
