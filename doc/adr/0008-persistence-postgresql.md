# ADR 0008 : Persistance : PostgreSQL, une base et un utilisateur par service

- **Date** : 2026-12-03
- **Statut** : Proposé
- **Décideurs** : rayan-ouer, Valtyyy, aludnier, skl1017

## Pourquoi un ADR

Les garanties du moteur (un run par événement, un poll par abonnement, outbox, historique non réécrit) reposent sur la base. Changer de moteur de stockage après le MVP oblige à réécrire les migrations et les requêtes des cinq services.

## Contexte

- ADR 0001 : cinq services, chacun propriétaire de sa base ; aucun service ne lit la base d'un autre.
- Les services sont écrits dans cinq langages (Go, Rust, TypeScript, Python, Ruby) : la base doit être bien supportée par chacun.
- `hook-service` tourne en plusieurs réplicas qui se partagent les polls, et doit dédupliquer les événements avant de publier un run via l'outbox.
- SYS-OBS exige qu'un run terminé ne puisse pas être réécrit.

Comparaison complète : [doc/tech-choices/persistence.md](../tech-choices/persistence.md).

## Alternatives

- **Une instance PostgreSQL par service** : rejetée pour ce projet, cinq fois le coût pour une isolation que l'on n'exploite pas. Le passage reste possible sans changer le code.
- **Une base avec un schéma par service** : rejetée, c'est une base partagée.
- **MySQL 8 / MariaDB** : viable, rejeté : `jsonb`, `ON CONFLICT … RETURNING` et DDL transactionnel en moins.
- **MongoDB** : rejeté, données relationnelles, outbox multi-documents, pas de support par plusieurs de nos bibliothèques.
- **SQLite** : rejeté, un seul écrivain, pas de partage entre réplicas.
- **Redis pour la déduplication** : rejeté, hors de la transaction de l'outbox.

## Décision

**PostgreSQL 17, une instance, une base et un utilisateur SQL par service** : `auth_db`, `connector_db`, `workflow_db`, `run_db`, `hook_db`.

- Chaque base appartient à son utilisateur ; `CONNECT` est retiré à `PUBLIC`. Une connexion à la base d'un autre service est refusée par le serveur.
- Le port n'est pas publié hors du réseau Compose ; les mots de passe sont des secrets Docker ; authentification `scram-sha-256`.
- Chaque service gère ses migrations avec son propre outil, versionné dans son dossier.
- Motifs imposés, prouvés par le [spike](../spikes/postgres/README.md) :
  - scheduler : `SELECT … FOR UPDATE SKIP LOCKED` (0 doublon à 16 réplicas, 41 850 sans le verrou) ;
  - déduplication : clé primaire `(subscription_id, event_key)` et `INSERT … ON CONFLICT DO NOTHING RETURNING`, avec l'écriture dans l'outbox dans la même instruction ;
  - historique : trigger qui refuse `UPDATE` et `DELETE` sur un run terminé.

## Conséquences acceptées

**Positives**

- Un seul composant de stockage à faire tourner, sauvegarder et superviser.
- L'isolation entre services est vérifiable, pas seulement une convention.
- Les garanties d'idempotence et d'historique tiennent même si le code d'un service se trompe.

**Négatives (assumées)**

- Une instance partagée est un point de panne commun : si elle tombe, tous les services tombent. Acceptable pour une démo, à revoir en production.
- Un service bruyant peut ralentir les autres (connexions, I/O). Chaque service plafonne son pool de connexions.
- Cinq outils de migration différents, un par langage.
- Le trigger d'immuabilité est du code dans la base, à tester comme le reste.
