# ADR 0009 : Déploiement continu sur Dokploy : prod sur `main`, staging sur `staging`

- **Date** : 2026-12-03
- **Statut** : Proposé
- **Décideurs** : Valtyyy (proposition), rayan-ouer, aludnier, skl1017
- **Ticket** : #139 (T176), story #65 (US08)

## Pourquoi un ADR

L'ADR 0003 suppose qu'un staging existe et que la CI déploie en prod au merge. Aucun des deux n'existait. Le choix de l'hébergement et du déclenchement engage l'équipe jusqu'à la soutenance : qui détient la machine, ce qui part en prod, et comment on teste une branche avant de la merger.

## Contexte

- La stack tourne déjà avec `docker compose up` (un `docker-compose.yml` racine qui inclut un Compose par service, ADR 0001, T033).
- Valty dispose d'un serveur Dokploy. Le DNS `*.valty.dev` passe par Cloudflare, qui termine le TLS, puis arrive sur le Traefik de Dokploy.
- Le repo `rayan-ouer/Area` est privé et appartient au compte de rayan. Seul lui peut installer une GitHub App, ajouter une deploy key ou créer un secret.

## Alternatives considérées

### A. GitHub App Dokploy et auto-deploy natif (rejeté)

L'App Dokploy est installée sur le compte de Valty. Pour la brancher sur un repo d'un autre compte, il faut une seconde installation et un second provider. C'est fragile, et rien n'attend la CI.

### B. Webhooks GitHub natifs vers Dokploy (rejeté)

C'est simple, mais le déploiement part à chaque push, même si la CI est rouge sur `staging`. La configuration vit dans les Settings du repo, invisible pour qui reprend le projet.

### C. Images construites en CI, poussées sur GHCR, tirées par Dokploy (rejeté pour M3)

C'est la cible propre : on construit une fois et on déploie l'image testée. Mais il faut des images pour la gateway et l'init PostgreSQL, et des identifiants de registre côté Dokploy. C'est trop de changements pour ce jalon. On le garde comme évolution possible.

### D. Dokploy en source git, déclenché par GitHub Actions après une CI verte (retenu)

Décrit ci-dessous.

## Décision

- **Un projet Dokploy « AREA »**, avec deux environnements et un Compose dans chacun :

  | Environnement | Branche | URL |
  |---|---|---|
  | production | `main` | <https://area.valty.dev> |
  | staging | `staging` | <https://area-staging.valty.dev> |

- **Source** : Dokploy clone le repo en SSH avec une deploy key en lecture seule, dédiée à ce projet. Il lance le `docker-compose.yml` racine avec `deploy/docker-compose.dokploy.yml`, qui ne publie aucun port sur l'hôte. Le domaine pointe sur le service `gateway` (port 8000). Chaque environnement a ses volumes et ses secrets (`.env` généré par Dokploy, valeurs aléatoires différentes en prod et en staging).
- **Déclenchement** : `.github/workflows/deploy.yml` s'exécute quand la CI d'un push sur `main` ou `staging` est verte. Il appelle le webhook Dokploy de l'environnement (secrets `DOKPLOY_WEBHOOK_PRODUCTION`, `DOKPLOY_WEBHOOK_STAGING`). Les déploiements apparaissent dans les environnements GitHub `production` et `staging`.
- **`staging` est une branche non protégée qui sert de pointeur de déploiement**, pas une branche d'intégration. Ce n'est pas la branche `dev` rejetée par l'ADR 0003 : rien n'y est mergé vers `main`. Pour tester sa branche :

  ```sh
  git push --force-with-lease origin <ma-branche>:staging
  ```

  La convention de l'ADR 0003 s'applique : on annonce `🚧 staging : <branche> (<prénom>), jusqu'à <heure>` dans le chat avant de pousser, puis `✅ staging libre`.

## Conséquences acceptées

**Positives**

- Merge sur `main`, CI verte, prod à jour : aucune étape manuelle (US08).
- Chacun peut tester sa branche dans un environnement identique à la prod avant de cocher la case du template de PR.
- La configuration de déploiement est dans le repo (override Compose, workflow, ADR).

**Négatives (assumées)**

- Le serveur appartient à un membre de l'équipe. Si Valty n'est pas joignable, personne d'autre n'a accès à Dokploy.
- Les images sont construites sur le serveur à chaque déploiement, pas en CI. L'image testée par la CI n'est donc pas celle qui tourne, et un build qui échoue n'est visible que dans Dokploy : le job GitHub ne fait qu'un smoke test.
- Les mots de passe PostgreSQL sont fixés au premier démarrage du volume (`backend/postgres/init`). Pour les changer, il faut vider le volume de l'environnement.
- Le staging est partagé et réécrit par force-push : la discipline du chat reste nécessaire.
- La mise en place dépend de rayan, seul admin du repo : il doit ajouter la deploy key et les deux secrets.
