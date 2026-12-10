# Rapport de choix : persistance

- **Date** : 2026-12-03
- **Issue** : #23
- **Décision** : [ADR 0008](../adr/0008-persistence-postgresql.md)
- **Preuve** : [spike PostgreSQL](../spikes/postgres/README.md)

## Ce qu'on doit stocker

Chaque service possède ses données (ADR 0001) ; aucun ne lit la base d'un autre.

| Service | Données | Ce qui compte |
|---|---|---|
| `auth-service` | users, user_identities, refresh_tokens, signing_keys, service_clients | unicité (e-mail, `provider + subject`), transactions |
| `connector-service` | connections, oauth_states | tokens chiffrés côté application (AES-256-GCM), expiration |
| `workflow-service` | workflows, workflow_versions, catalog_snapshots, outbox | graphe en JSON, versions immuables, outbox transactionnelle |
| `run-service` | runs, run_steps | historique en ajout seul, requêtes par période (SYS-OBS) |
| `hook-service` | trigger_subscriptions, seen_events, outbox | scheduler partagé entre réplicas, déduplication, outbox |

Les données sont relationnelles (un utilisateur a des identités, un workflow a des versions, un run a des étapes), avec quelques champs semi-structurés : le graphe d'un workflow, les entrées et sorties d'une étape.

## Critères

| Critère | Pourquoi il compte ici |
|---|---|
| Transactions et contraintes | Outbox écrite dans la même transaction que la donnée ; unicité de `seen_events`, des identités, des e-mails |
| Concurrence entre réplicas | Plusieurs `hook-service` se partagent les polls sans doublon |
| Isolation entre services | Un service ne doit pas pouvoir lire la base d'un autre, même par erreur |
| Sécurité | Moindre privilège, authentification forte, base non exposée, secrets hors du code |
| JSON | Graphe des workflows, entrées et sorties des étapes, payloads de l'outbox |
| Support par les 5 stacks | Go (`pgx`, `sqlc`, Goose), Rust (`sqlx`), TypeScript (Drizzle), Python (SQLAlchemy), Ruby (Active Record) |
| Coût d'exploitation | 4 personnes, un `docker compose up`, une machine de démo |

## Alternatives

### PostgreSQL, une instance, une base et un utilisateur par service (retenu)

- **Transactions et contraintes** : complètes. `INSERT … ON CONFLICT DO NOTHING RETURNING` fait la déduplication et l'outbox en une instruction (spike : 160 000 réceptions, 10 000 messages, aucun en double).
- **Concurrence** : `FOR UPDATE SKIP LOCKED` partage les lignes dues entre réplicas (spike : 0 doublon à 16 réplicas ; 41 850 doublons sans le verrou).
- **Isolation** : `REVOKE ALL ON DATABASE … FROM PUBLIC` puis `GRANT CONNECT` au seul propriétaire. Une connexion vers la base d'un autre service est refusée par le serveur, pas par une convention.
- **Sécurité** : rôles par base, `scram-sha-256`, port non publié hors du réseau Compose, mots de passe en secrets Docker. Les tokens tiers restent chiffrés par `connector-service` avant d'arriver en base : une fuite de dump ne suffit pas à les lire. Un trigger peut rendre une table en ajout seul (spike : un run terminé ne se réécrit pas).
- **JSON** : `jsonb` indexable pour le graphe et les payloads.
- **Stacks** : PostgreSQL est la cible de premier rang des cinq bibliothèques retenues.
- **Coût** : un seul conteneur, une seule sauvegarde (`pg_dump` par base), une seule version à suivre.

### PostgreSQL, une instance par service (rejeté pour ce projet)

Isolation plus forte (une panne ou une saturation ne touche qu'un service) et réglages par service. Mais cinq conteneurs, cinq volumes et cinq fois la mémoire de base sur une machine de démo, pour un gain que le projet ne mesurera pas. Les services ne connaissent qu'une URL de connexion : passer à une instance par service plus tard ne change pas le code.

### PostgreSQL, une seule base avec un schéma par service (rejeté)

Moins de bases à créer, mais l'isolation repose sur les droits de schéma dans une même base : une requête qui joint deux schémas reste possible et tentante. C'est exactement la base partagée que l'ADR 0001 interdit.

### MySQL 8 / MariaDB (rejeté pour ce projet)

Viable : transactions, `SKIP LOCKED` depuis MySQL 8.0, JSON. Rejeté parce que PostgreSQL fait mieux sur les points qui nous servent (`jsonb` indexable, `ON CONFLICT … RETURNING`, DDL transactionnel pour les migrations, contraintes et triggers plus expressifs). Non testé en spike : rejet sur documentation.

### MongoDB (rejeté)

Souple pour le graphe JSON, mais nos données sont relationnelles et nos garanties reposent sur des transactions multi-documents (outbox), qui exigent un replica set. Pas d'équivalent direct à `SKIP LOCKED` : il faut un `findOneAndUpdate` par document. Active Record et Drizzle ne le supportent pas, `sqlx` non plus. Non testé en spike : rejet sur documentation.

### SQLite par service (rejeté)

Aucun serveur à faire tourner, mais un seul écrivain à la fois et un fichier local : impossible de partager le scheduler entre plusieurs réplicas de `hook-service`, et chaque réplica aurait sa propre base.

### Redis pour `seen_events` (rejeté)

Rapide pour un `SET NX`, mais un composant de plus, et la déduplication ne serait plus dans la même transaction que l'outbox : un crash entre les deux perd ou duplique un run. PostgreSQL le fait déjà en une instruction.

## Conclusion

**PostgreSQL 17, une instance, une base et un utilisateur SQL par service.** C'est la seule option qui donne, dans un seul composant, les transactions de l'outbox, la déduplication par contrainte, le scheduler partagé par `SKIP LOCKED` et une isolation imposée par le serveur. Le spike le montre sur les trois garanties dont le moteur dépend.
