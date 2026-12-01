# ADR 0005 : Stack du client web : React + TypeScript

- **Date** : 2026-12-01
- **Statut** : Proposé
- **Décideurs** : rayan-ouer, Valtyyy, aludnier, skl1017


## Pourquoi un ADR

Le choix de la stack web conditionne le builder de workflows, l'accessibilité WCAG AA, l'i18n et la génération du client depuis OpenAPI. Changer de langage ou de framework après le MVP oblige à réécrire le client entier.

## Contexte

- Le serveur est en micro-services. Le client ne gère que la présentation et l'interaction ; le contrat avec le serveur est la description OpenAPI.
- Le **builder de workflows est web uniquement** : c'est le besoin le plus spécifique de ce client.
- L'exécution des workflows s'affiche en temps réel (le transport est décidé dans son propre ADR ; cet ADR ne le tranche pas).
- Le client respecte **WCAG AA** et propose **2 langues** sur le parcours principal.
- Les frameworks full-stack sont déconseillés par le sujet : le web est une SPA qui parle à l'API.
- Choix d'équipe : le web et le mobile utilisent **deux langages différents**, pour répartir les compétences et supprimer tout couplage de code entre les clients.

## Alternatives considérées

- **Vue 3 + Vite** : bon candidat, avec Vue Flow pour le builder, mais l'écosystème de canvas et de génération de client est moins riche. Rejeté.
- **Svelte (SPA)** : très bon candidat, mais écosystème plus petit et tentation d'utiliser SvelteKit, qui est un full-stack. Rejeté.
- **Angular** : très structuré, mais verbeux et trop lourd pour un projet de quelques semaines. Rejeté.
- **Flutter Web** : rendu canvas, accessibilité web insuffisante pour WCAG AA, et même langage que le mobile si Flutter y était retenu. Rejeté.

## Décision

| Élément | Choix |
|---|---|
| Langage | TypeScript |
| Framework | React + Vite (SPA) |
| Builder | React Flow (xyflow), avec un **mode liste d'étapes** accessible |
| Données serveur | TanStack Query |
| Routage | React Router (ou TanStack Router) |
| i18n | i18next / react-i18next (FR/EN) |
| Contrat | client et types générés depuis OpenAPI (orval ou openapi-typescript) |

### Pourquoi TypeScript

- C'est le langage natif de l'écosystème navigateur : toutes les bibliothèques de canvas, d'accessibilité et de test web y sont disponibles.
- Les types générés depuis OpenAPI donnent un contrat vérifié à la compilation : si le serveur change un champ, le client ne compile plus au lieu d'échouer à l'exécution.
- Le builder manipule un graphe de nœuds avec des données typées (clés publiées, références `{{ node_2.file_id }}`) : le typage statique réduit les erreurs sur ce modèle.

### Pourquoi React

- **React Flow (xyflow)** est la référence pour un builder en nœuds : nœuds personnalisés, arêtes, validation de connexions, large communauté et documentation.
- orval et openapi-typescript génèrent des hooks TanStack Query directement depuis OpenAPI.
- `EventSource` est natif dans le navigateur et s'intègre au cache TanStack Query.
- Le rendu DOM permet de construire le mode liste d'étapes et d'auditer l'accessibilité avec des outils standards (axe, Lighthouse, eslint-plugin-jsx-a11y).
- La disponibilité de ressources et de profils connaissant React réduit le risque sur un jalon à une semaine.

## Conséquences acceptées

**Positives**

- SPA statique, simple à servir derrière Docker Compose.
- Meilleur outillage disponible pour le builder en nœuds.
- Types et hooks générés : pas de modèle de données écrit à la main.
- Audit d'accessibilité reproductible avec des outils standards.

**Négatives (assumées)**

- React est une bibliothèque, pas un framework : routeur, état et formulaires sont des choix d'assemblage qui demandent de la discipline.
- Le canvas du builder est difficile à rendre accessible : le **mode liste n'est pas optionnel**, il fait partie de la définition de « terminé ».
- Les dépendances npm sont une surface d'attaque : audit de dépendances en CI.
- Les tokens ne doivent pas être stockés dans `localStorage` sans réflexion (XSS).
- Aucun code partagé avec le client mobile : les modèles sont dupliqués, d'où l'importance de la génération depuis OpenAPI.
