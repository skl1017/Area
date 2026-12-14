# AREA

Projet Epitech de 4 personnes : une suite d'automatisation inspirée d'IFTTT / Zapier, avec un serveur d'application, un client web et un client Android. L'enjeu n'est pas de connecter deux API, c'est d'assembler un produit qui tourne seul, survit à ses pannes et peut être repris par quelqu'un d'autre.

Équipe (comptes GitHub) : `skl1017` (Loan), `rayan-ouer` (Rayan, « rywr »), `Valtyyy` (Valentin, « Valty »), `aludnier` (Ayrton).

## Où trouver quoi

| Sujet | Source |
|---|---|
| Architecture complète (7 frames : vue d'ensemble, `Node<T,U>`, moteur, exécution, auth, contrats, déploiement) | Notion « AREA › Architecture » et `doc/adr/assets/0001-AREA_architecture_micro-services.html` |
| Décisions | `doc/adr/NNNN-*.md` (une décision = un ADR) |
| Preuves pratiques | `doc/spikes/<nom>/` (un spike = un README avec résultat et temps passé) |
| Découpage du projet | GitHub Projects « Planning Area » (epics → user stories → tâches en sous-issues, milestones M1 / M2 / M3) |
| Barème, jalons, features | Notion « AREA › Barème / Jalons / Features additionnelles » |

## Architecture (ADR 0001)

- **Gateway Traefik** : point d'entrée unique (`/api/v1`, `/hooks`, `/api/docs`). Les routes `/internal/*` ne sont jamais exposées.
- **5 micro-services, une base PostgreSQL chacun** (une instance, une base et un utilisateur SQL par service). Aucun service ne lit la base d'un autre : il passe par l'API ou les événements.
  - `auth-service` : comptes, login local (Argon2id + confirmation e-mail), OIDC (Google, Microsoft ; code flow + PKCE), JWT EdDSA avec `kid`, JWKS sur `/.well-known/jwks.json`, jetons de service `client_credentials`.
  - `connector-service` : OAuth2 vers les services tiers, tokens chiffrés AES-256-GCM (envelope encryption), refresh, `paused_auth`.
  - `workflow-service` : CRUD, validation à l'enregistrement, versions immuables, catalogue (`/about.json`, `/api/v1/catalog`), mode test.
  - `run-service` : historique des runs et des étapes, `GET /runs`, `GET /runs/{id}`, flux SSE.
  - `hook-service` : scheduler de polling (SKIP LOCKED), webhooks HMAC, déduplication `seen_events` + outbox, baseline.
- **Worker ×N** : stateless, seul à exécuter le code des nodes (`run`, `poll`, `parseWebhook`, `options`).
- **RabbitMQ** : `area.jobs` (direct) pour le travail, `area.events` (topic) pour les faits ; retries 5 s / 30 s / 5 min puis `q.dead`. Ack manuel, at-least-once, idempotence `runId:nodeId`, outbox transactionnelle. Timeouts : 30 s par node, 5 min par run.
- **`area-nodes`** : la seule implémentation de chaque node. `Node<T,U>` avec `meta`, `inputs`, `outputs`, `run(items: T[]): U[]` ; `TriggerNode` (`poll`, `parseWebhook`) ; `Condition` ; `NodeRegistry` qui génère le catalogue JSON. Une Action / REAction = une classe + une ligne de registre + des clés i18n.

### Règles du moteur (ne pas les contourner)

- Stockage en graphe `nodes` + `edges` ; aucun maximum codé dans le modèle.
- Validation à l'enregistrement, refus 422 au format RFC 9457 : un seul trigger, graphe connexe sans cycle ni fusion, au plus une condition et jamais dans une branche, config conforme aux `inputs`, connexion qui couvre les scopes, chaque `{{ x.key }}` vise un ancêtre et une clé déclarée.
- Templates `{{ nodeId.key }}` lus par un parser strict : **jamais d'évaluation de code**.
- Valeur absente : input requis → `NodeError MISSING_VALUE` non retryable ; optionnel → chaîne vide.
- Une branche vide est autorisée. Un run = un événement. Une erreur non retryable arrête le run, la suite passe `skipped`.

## Stack

| Partie | Choix | Statut |
|---|---|---|
| `hook-service`, Worker, `area-nodes` | Go | ADR 0005 (PR #16) |
| Client web | React + Vite + TypeScript, React Flow, TanStack Query, i18next, client généré depuis OpenAPI | ADR 0007, proposé (PR #19) |
| Client Android | Expo (React Native + TypeScript), mêmes outils que le web (openapi-fetch, TanStack Query, i18next) | ADR 0010, proposé (remplace ADR 0006) |
| `auth`, `connector`, `workflow`, `run` | **Non décidé** (Auth évoqué en JS) | Rapport back-end à faire |
| Persistance | PostgreSQL, une base par service | Proposé, rapport à faire |

Ne suppose pas un langage non décidé : demande, ou propose un ADR.

## Contrats

- OpenAPI 3.1 par service, générée depuis le code, agrégée sur `/api/docs`. C'est le contrat entre clients et serveur : un test de contrat en CI doit échouer si le code et la spec divergent. Erreurs en `application/problem+json`.
- AsyncAPI 3.1 pour les événements du broker : chaque événement doit être défini dans un fichier `doc/api/v0/*.asyncapi.yaml`. Ajouter ou modifier un événement commence par mettre à jour ce fichier.
- Le catalogue vient du code (`registry.toCatalog()` → `catalog.announced`). Ne jamais écrire un second catalogue à la main.
- Le builder est **web uniquement**. Le mobile liste, active / désactive et montre les runs.

## Barème (M = 4)

- S ≥ 5 services disponibles sur **les deux** clients, dont ≥ 3 en OAuth2 : Linear, GitHub, Gmail (OAuth2), Discord, Telegram (ADR 0004). Aucune marge.
- A + R ≥ 10 (15 prévues).
- D ≥ 8 : SYS-OBS (3), ENG-ASYNC (3), ENG-TEMPLATES (3), ENG-EXT (2), AI-NODE (3), AI-MULTIMODAL (2), AI-EVAL (2) = **18**. Une feature ne compte que si **tous** ses critères sont observables.
- Jalons : Plan (25/11), MVP (16/12 : workflow trigger + condition + 2 réactions de bout en bout, CI, OpenAPI servie, ≥ 6 points de features observables), Final (date à fixer).

## Conventions

- **Arborescence** : décisions dans `doc/adr/` (assets dans `doc/adr/assets/NNNN-*`), spikes dans `doc/spikes/<nom>/`. Noms de fichiers en anglais.
- **Langue** : code, commentaires et messages de commit en anglais ; ADR, issues, PR et README de spike en français.
- **Commits** : Conventional Commits sans espace avant la parenthèse, verbe à l'impératif : `feat(worker): add retry topology`, `docs(adr): add ADR 0008 on …`.
- **Branches** (ADR 0003) : `main` protégée (PR + 1 approbation + CI verte), branches courtes depuis `main`, rebase sur `main` en cas de conflit. Préfixes : `feat/`, `fix/`, `docs/`, `adr/`, `spike/`. Pas de branche `dev`.
- **PR** : courtes, en français, avec le template du repo et `Closes #N`. Le détail va dans le README ou l'ADR, pas dans la PR.
- **ADR** : date, statut, décideurs, pourquoi un ADR, contexte, alternatives (rejetées *pour ce projet*), décision, conséquences acceptées. Un numéro est attribué quand la décision est prise. On ne réécrit pas un ADR accepté : on le remplace (« Remplacé par NNNN »).
- **Spike** : objectif, résultat, temps passé, commandes pour rejouer, ce qui a été pénible.
- **Organisation** (ADR 0002) : Scrumban dans GitHub Projects « Planning Area » ; itérations de 2 semaines ; colonnes Todo / In progress / In review / Done ; WIP 1 ticket en cours par personne ; chaque issue a une priorité (P0–P2), une taille (XS–XL) et une itération. Hiérarchie : epic → user story → tâche (sous-issues).
- **Attribution** : ne jamais ajouter Claude comme contributeur. Pas de trailer `Co-Authored-By`, pas de ligne « Generated with Claude Code » dans les commits, PR ou issues.

## Ce qu'il ne faut pas faire

- Partager une base entre services, ou appeler une route `/internal/*` depuis un client.
- Écrire la logique d'un node ailleurs que dans `area-nodes`, ou coder en dur une liste de services côté client.
- Évaluer une expression dans un template.
- Toucher à une branche, une issue ou une PR d'un autre membre sans qu'on te le demande.
- Pousser directement sur `main`, ou forcer un push sans accord explicite.
