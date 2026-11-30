# ADR 0002 : Organisation de l'équipe en Scrumban

- **Date** : 2026-11-30
- **Statut** : Accepté
- **Décideurs** : rayan-ouer, Valtyyy, aludnier, skl1017

## Pourquoi un ADR

La façon dont l'équipe planifie et suit le travail détermine sa capacité à tenir les trois rendus. Écrire ce choix permet à chacun de s'y référer, et aux correcteurs de comprendre comment le projet a été mené.

## Contexte

- Équipe de 4 personnes, sans QA dédiée.
- Trois jalons fixés : Plan (semaine 1), MVP (semaine 4), produit final.
- Le travail mêle des tâches planifiables (services, nodes, écrans) et des imprévus (bugs, retours de CI, API tierces qui changent).
- Le projet avance en parallèle d'autres modules : la disponibilité de chacun varie d'une semaine à l'autre, et un engagement figé sur deux semaines est difficile à tenir.
- Une partie du travail est exploratoire (spikes JWKS, RabbitMQ, SSE…) : on ne connaît la taille réelle d'une tâche qu'après l'avoir creusée.
- Chaque push sur `main` est poussé automatiquement vers le dépôt miroir : `main` doit rester propre en permanence, tout passe par une PR.

## Alternatives considérées

- **Scrum strict** (sprints à périmètre figé, toutes les cérémonies) : écarté. Avec des disponibilités variables, des spikes et des imprévus, le périmètre d'un sprint aurait rarement tenu. Les cérémonies complètes (planning, daily, revue, rétro) et les rôles (Product Owner, Scrum Master) pèsent lourd pour 4 personnes qui développent toutes.
- **Kanban pur** (flux continu, sans itérations) : écarté. Sans rythme, rien ne force à prendre du recul ni à vérifier qu'on avance vers le prochain jalon. Avec des dates de rendu fixes, il faut des points de contrôle réguliers.
- **Pas de méthode formelle** (chacun prend des tickets au fil de l'eau) : écarté. Avec 5 micro-services, un Worker, le Web et Android, le travail se chevaucherait et les blocages ne seraient pas vus à temps.

## Décision

L'équipe travaille en **Scrumban** : un tableau Kanban pour le flux quotidien, avec un rythme d'itérations emprunté à Scrum.

- **Outil et tableau** : GitHub Projects, projet « Planning Area ». Les issues du dépôt y sont ajoutées automatiquement.
  - Colonnes (champ *Status*) : **Todo**, **In progress**, **In review**, **Done**.
  - Vues : *Backlog* (toutes les issues), *Board* (le flux), *Current iteration* (le travail des 2 semaines en cours), *Roadmap* (les jalons).
  - Chaque issue a une **priorité** (P0 à P2) et une **taille** (XS à XL).
- **Limites de WIP** :
  - **In progress** : 1 ticket par personne, 2 au maximum si le premier est bloqué en attente d'un tiers.
  - **In review** : 4 tickets au maximum. Quand la limite est atteinte, on relit les PR des autres avant de commencer un nouveau ticket.
- **Durée d'itération et rituels** : itérations de **2 semaines** (champ *Iteration* du projet).
  - **Planning** en début d'itération (30 min) : on choisit dans le backlog les tickets à viser, en fonction du prochain jalon. C'est un objectif, pas un engagement figé : un ticket urgent peut entrer en cours de route.
  - **Point quotidien** asynchrone (message court : fait, prévu, bloqué). Un appel de 10 min est organisé seulement en cas de blocage.
  - **Revue et rétrospective** en fin d'itération (45 min au total) : démo de ce qui est fini, puis ce qu'on garde et ce qu'on change pour la suite.
- **Définition de « terminé »** (à aligner avec l'ADR 0003) : un ticket passe en **Done** quand sa PR est relue et approuvée par au moins un autre membre, que la CI est verte, que la PR est mergée sur `main` et qu'elle a été testée en staging. Les tickets d'étude (spikes, ADR) sont terminés quand leur conclusion est écrite dans `doc/`.
- **Priorisation** : le backlog est trié en équipe pendant le planning, sans Product Owner dédié. En cas de désaccord, on tranche à la majorité.
  - **P0** : nécessaire pour le prochain jalon, ou bloquant.
  - **P1** : prévu pour le jalon suivant.
  - **P2** : bonus, à faire si le temps le permet.
  - Avant le Plan, les P0 sont les ADR et les spikes. Avant le MVP, ce sont les éléments du MVP (stack Compose, authentification, un service OAuth2, un workflow complet). Ensuite, ce sont les services et les actions/réactions qui manquent pour atteindre les minimums du sujet.

## Conséquences acceptées

**Positives**

- Les imprévus (bug, API tierce qui change, CI cassée) entrent dans le flux sans casser un sprint.
- Les limites de WIP poussent à finir et à relire avant de commencer autre chose : moins de PR qui traînent, moins de travail à moitié fait au moment des rendus.
- Les itérations donnent des points de contrôle réguliers pour vérifier qu'on avance vers le prochain jalon.
- Le tableau GitHub Projects est relié aux issues et aux PR : l'état du projet est visible sans effort de mise à jour séparé.

**Négatives (assumées)**

- Moins de cadre qu'en Scrum : sans engagement de sprint, il est plus facile de laisser glisser un ticket d'une itération à l'autre.
- Sans Scrum Master dédié, les rituels et les limites de WIP reposent sur la discipline de chacun.
- Sans Product Owner, la priorisation en équipe peut prendre du temps en cas de désaccord.
- Le point quotidien asynchrone détecte les blocages moins vite qu'un daily à l'oral.
