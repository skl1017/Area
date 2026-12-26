# Décisions d'architecture (ADR)

Un ADR par décision importante : le besoin, les alternatives envisagées et pourquoi elles ont été rejetées **pour ce projet**, la décision, et les conséquences que l'équipe accepte. Un ADR accepté n'est jamais réécrit : s'il est remis en cause, un nouvel ADR le remplace et l'ancien passe « Remplacé par NNNN ». L'historique des révisions se lit donc dans cette liste.

## Index

| N° | Décision | Statut | Alternatives rejetées | Conséquences principales | Révisions |
|---|---|---|---|---|---|
| [0001](0001-distributed-architecture-with-workers.md) | Micro-services et Worker générique piloté par RabbitMQ ; tout le code des nodes dans `area-nodes` | Accepté (30/11) | Monolithe en clean architecture ; « node master » avec un conteneur par node | Outbox, idempotence et cohérence à terme à gérer ; un bus à exploiter ; le Worker se met à l'échelle seul | Exécution précisée par [`workflow.md`](../workflow.md) |
| [0002](0002-team-organization-with-scrumban.md) | Scrumban dans GitHub Projects, itérations de 2 semaines, 1 ticket en cours par personne | Accepté (30/11) | Scrum strict ; Kanban pur ; pas de méthode | Tickets découpés et priorisés (P0–P2, XS–XL) | Projet restauré le 14/12 après la perte de l'ancien dépôt |
| [0003](0003-branching-policy.md) | `main` protégée (PR, 1 approbation, CI verte), branches courtes, rebase | Accepté (30/11) | Branche `dev` intermédiaire | Pas d'intégration différée ; staging par push forcé sur `staging` (ADR 0009) | |
| [0004](0004-third-party-services.md) | Services tiers : Linear, GitHub, Gmail (OAuth2), Discord, Telegram | Accepté (30/11) | Google Calendar et Trello ; Slack ; plus de services Google ; Outlook ; Notion | Aucune marge sur S ≥ 5 : chaque service est obligatoire | |
| [0005](0005-go-for-hook-and-worker.md) | Go pour hook-service, le Worker et `area-nodes` | Accepté (30/11) | TypeScript ; Python ; Rust (écarté pour le MVP) | Une seule implémentation par node pour hook et Worker ; au moins deux langages côté back ; un node IA en Python ne pourrait pas vivre dans le binaire du Worker | |
| [0006](0006-client-mobile-stack.md) | Client Android en Kotlin Multiplatform | **Remplacé par 0010** | Flutter, React Native, Kotlin natif | — | Remplacé le 14/12 |
| [0007](0007-client-web-stacks.md) | Client web en React + Vite + TypeScript | Proposé | Vue 3 ; Svelte ; Angular ; Flutter Web | Client généré depuis OpenAPI ; builder en React Flow | Socle passé sur shadcn et TanStack (#252) |
| [0008](0008-persistence-postgresql.md) | PostgreSQL 17, une instance, une base et un utilisateur par service | Proposé | Une instance par service ; un schéma par service ; MySQL ; MongoDB ; SQLite ; Redis pour la déduplication | Aucune jointure entre services ; suppression propagée par événement. Détail : [`persistence.md`](../persistence.md) | |
| [0009](0009-continuous-deployment-dokploy.md) | Déploiement continu sur Dokploy, déclenché par GitHub Actions après une CI verte | Proposé | App GitHub Dokploy ; webhooks natifs ; images publiées sur GHCR (reporté) | Aucune étape manuelle de `main` à la prod ; images construites sur le serveur, pas en CI ; un seul membre a accès à Dokploy | Dépôt déplacé vers `skl1017/Area` le 14/12 |
| [0010](0010-mobile-client-expo.md) | Client mobile en Expo (React Native + TypeScript) | Proposé (14/12) | Garder KMP ; React Native sans Expo ; Capacitor ; Flutter | Code partagé avec le web dans `@area/shared` | Remplace 0006 |
| [0011](0011-webhook-received-trigger.md) | Trigger `webhook.received`, webhooks utilisateur, HMAC dans hook-service | Proposé (26/12) | Webhook par souscription + vérif dans le Worker ; remplacement des triggers polling GitHub / Linear | Deux chemins de détection pour GitHub / Linear ; doc architecture à aligner en PR 3 | Complète ADR 0004 sur les webhooks |

## Décisions prises sans ADR dédié

Ces décisions sont appliquées dans le code et documentées ailleurs, mais n'ont pas (encore) leur ADR. Elles sont listées ici pour qu'aucune ne reste implicite.

| Décision | Où elle est documentée | Alternatives envisagées |
|---|---|---|
| Langages des autres services : TypeScript (auth), Rust (connector), Ruby (workflow), Python (run) | Notion « AREA › Techniques › Stack's services », issue #22 | Tout en TypeScript, tout en Go. **ADR à écrire.** |
| JWT signés en EdDSA (Ed25519) avec `kid`, JWKS public, jetons de service `client_credentials` | [`ARCHITECTURE.md`](../ARCHITECTURE.md#authentification-et-jwks) | RS256, ES256 ; mTLS ou secret partagé entre services |
| Gateway Traefik | [`ARCHITECTURE.md`](../ARCHITECTURE.md#gateway), `gateway/` | Nginx, Kong |
| Workflow en graphe `nodes` + `edges`, règles dans le validateur | [`workflow.md`](../workflow.md#définition-dun-workflow) | Liste d'étapes avec branches imbriquées |
| Un message par run, avec un checkpoint par node (à venir) | [`workflow.md`](../workflow.md#sémantique-des-échecs), T018 (#123) | Un message par node |
| Catalogue annoncé par le Worker au démarrage | [`ARCHITECTURE.md`](../ARCHITECTURE.md#catalogue-openapi-et-gateway) | Fichier généré au build, lu par workflow-service |
| Valeur absente : input requis → échec, optionnel → chaîne vide | [`workflow.md`](../workflow.md#données-entre-nodes) | Toujours vide ; valeur par défaut par champ |
| Branche vide d'une condition valide | [`workflow.md`](../workflow.md#validation-à-lenregistrement) | Refusée à l'enregistrement |
| Mode test : vraies données du trigger possibles, réactions simulées (`DryRun`) | [`workflow.md`](../workflow.md#exécution-dun-run), T104 (#108) | Réactions réelles |
| Pas de retry après une réaction réussie tant que le checkpoint n'existe pas | [`workflow.md`](../workflow.md#sémantique-des-échecs), PR #251 | Retry complet, au risque de doubler l'effet |

## Écrire un ADR

1. Copier la structure d'un ADR existant : date, statut, décideurs, pourquoi un ADR, contexte, alternatives (rejetées *pour ce projet*), décision, conséquences acceptées.
2. Nommer le fichier `NNNN-titre-en-anglais.md` ; le numéro est attribué quand la décision est prise.
3. Ouvrir une PR `adr/…` en statut « Proposé » ; il passe « Accepté » quand l'équipe l'approuve.
4. Pour revenir sur une décision acceptée : nouvel ADR, et l'ancien passe « Remplacé par NNNN ».
5. Ajouter la ligne dans l'index ci-dessus.
