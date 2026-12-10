# Spike : PostgreSQL, une base par service, scheduler et déduplication (#23)

## Question

Une seule instance PostgreSQL avec une base et un utilisateur SQL par service tient-elle les trois garanties dont le moteur dépend ?

1. Un service ne peut pas lire la base d'un autre.
2. Plusieurs réplicas de `hook-service` se partagent les polls sans qu'un abonnement soit traité deux fois (`FOR UPDATE SKIP LOCKED`).
3. Un même événement reçu plusieurs fois ne déclenche qu'un run, et le message part dans l'outbox dans la même transaction (contrainte d'unicité sur `seen_events`).

En bonus, une garantie de SYS-OBS : un run terminé ne peut plus être réécrit ni supprimé.

## Résultat

**Temps passé : ~20 min** (avec Claude). PostgreSQL 17, sur un portable, dans Docker.

| Preuve | Résultat |
|---|---|
| Isolation | `auth_svc` qui se connecte à `hook_db` : `permission denied for database`. `hook_svc` sur `hook_db` : OK. |
| Scheduler, 8 réplicas, 2 000 abonnements | `SKIP LOCKED` : **0 doublon**, 394 ms. Même requête sans verrou : **5 000 claims en double**, 1 518 ms. |
| Scheduler, 16 réplicas, 10 000 abonnements | `SKIP LOCKED` : **0 doublon**, 853 ms. Sans verrou : 41 850 claims en double, 7 050 ms. |
| Déduplication + outbox, 8 réplicas × 2 000 événements | 16 000 réceptions, **2 000 messages** dans l'outbox, un par événement, 596 ms. |
| Déduplication + outbox, 16 × 10 000 | 160 000 réceptions, 10 000 messages, 2 077 ms. |
| Run terminé | `UPDATE` et `DELETE` refusés par un trigger, quel que soit le code du service. |

- **Le verrou est indispensable, pas décoratif.** La version naïve est la même requête sans `FOR UPDATE SKIP LOCKED` : en `READ COMMITTED`, deux réplicas lisent les mêmes lignes dues, puis le second met à jour après le commit du premier. Chaque abonnement est alors pollé plusieurs fois.
- **`SKIP LOCKED` est aussi plus rapide** : les réplicas ne s'attendent pas, chacun prend les lignes libres.
- **`INSERT … ON CONFLICT DO NOTHING RETURNING`** suffit pour la déduplication : seule la première réception renvoie une ligne, et l'insertion dans l'outbox se fait dans la même instruction. Il n'y a pas de fenêtre où un run serait publié sans être marqué vu, ni l'inverse.

## Rejouer

```sh
cd doc/spikes/postgres
./run.sh                  # 2 000 lignes, 8 réplicas
N=10000 W=16 ./run.sh     # plus de charge
docker compose down -v
```

`init/01-databases.sh` crée les cinq bases et les cinq utilisateurs. `sql/` contient le schéma et les procédures de chaque preuve. `run.sh` lance les réplicas en parallèle (une session `psql` chacun) et affiche `PASS` / `FAIL`.

## Ce qui a été pénible

- **Une première version naïve n'aurait rien montré** si les réplicas avaient été lancés les uns après les autres. Il faut de vraies sessions concurrentes et une petite pause pendant que les lignes sont verrouillées (`pg_sleep(0.005)`), sinon la course n'arrive presque jamais.
- **`now()` est figé par transaction** : la boucle doit committer à chaque lot (d'où une procédure, pas une fonction) pour que l'heure avance.
- **Les réplicas sont simulés par des sessions SQL**, pas par du code Go. Le comportement du verrou est le même, mais le vrai scheduler devra rejouer ce test avec `pgx` dans la CI.

## Conséquence pour le projet

- Les requêtes du scheduler et de la déduplication de `hook-service` peuvent reprendre celles de `sql/` telles quelles.
- La règle « un run terminé ne se réécrit pas » (SYS-OBS, T073) peut être garantie par la base de `run-service`, pas seulement par son code.
- Le choix est formalisé dans l'[ADR 0008](../../adr/0008-persistence-postgresql.md) et comparé aux alternatives dans [doc/tech-choices/persistence.md](../../tech-choices/persistence.md).
