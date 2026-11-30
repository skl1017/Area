# Spike : SSE pour suivre les runs + Workers ×N

**Question** : peut-on suivre les runs en temps réel via SSE avec N workers en
parallèle ? Que coûtent la concurrence, la mémoire et le démarrage d'un conteneur ?

**Réponse** : oui, avec Postgres seul. Un worker pèse environ 2 Mio, démarre en
environ 340 ms (conteneur compris), et le débit augmente linéairement avec N.

> Code jetable : il sert à mesurer, pas à être mergé.

## Architecture

```
navigateur ──SSE──▶ api ◀── LISTEN ── Postgres ◀── INSERT + NOTIFY ── worker ×N
```

- **File** : table `runs`. Chaque worker prend un run avec `FOR UPDATE SKIP LOCKED` (jamais de double prise).
- **Événements** : table `run_events` + `NOTIFY` → l'API les pousse en SSE.
- **Reconnexion** : `Last-Event-ID` → l'API rejoue l'historique depuis la DB, puis passe au direct.
- **Crash d'un worker** : un run sans heartbeat depuis 10 s est remis en file (`requeued`).

## Structure

```
src/
  lib.rs           partagé : connexion + migration, emit / finish, helpers d'env
  schema.sql       tables runs, run_events, workers
  bin/api/
    main.rs        routes HTTP + flux SSE (replay puis direct)
    hub.rs         LISTEN Postgres -> broadcast par run
  bin/worker.rs    claim SKIP LOCKED, exécution, heartbeat, reaper
  bin/loadgen.rs   crée des runs, suit les flux SSE, vérifie et mesure
static/index.html  mini viewer (EventSource)
scripts/bench.sh   bench N workers -> results/
```

## Lancer

```bash
docker compose up -d --build --scale worker=4   # http://localhost:8080 (API_PORT pour changer)
./scripts/bench.sh 1 2 4 8                      # résultats dans results/
```

## Résultats

200 runs lancés d'un coup, 4 runs en parallèle par worker.

| Workers | Démarrage des conteneurs | Mémoire par worker | Débit (runs/s) | Erreurs |
|---|---|---|---|---|
| 1 | 337 ms | ~2 Mio | 3,7 | 0 |
| 2 | 471 ms | ~2 Mio | 7,5 | 0 |
| 4 | 685 ms | ~2 Mio | 14,3 | 0 |
| 8 | 1193 ms | ~2 Mio | 26,2 | 0 |

| Test | Résultat |
|---|---|
| 2000 clients SSE simultanés | ✅ 0 erreur, API ≈ 85 Mio (≈ 35 Kio par client) |
| Client connecté en retard | ✅ rattrape tout l'historique |
| `kill -9` d'un worker | ✅ runs repris par un autre worker après 10 s |
| Arrêt propre (`docker stop`) | ✅ 1,4 s, aucun run perdu |

## Conclusions

- **Concurrence** : le débit suit N ; aucun run n'est traité deux fois.
- **Mémoire** : négligeable côté worker. Côté API, la limite n'est pas la RAM mais le nombre de fichiers ouverts.
- **Démarrage** : ajouter des workers n'est pas un problème. En revanche, il ne faut pas lancer un conteneur par run (au moins 300 ms de plus par run).

## À reprendre dans le vrai code

1. **Limite de fichiers ouverts (`nofile`) ≥ 65536 sur l'API** : avec la valeur par défaut (1024), on plafonne à environ 1000 clients SSE.
2. **Bail + heartbeat** sur les runs : sans eux, un worker qui crashe laisse ses runs bloqués pour toujours. Un run pouvant alors s'exécuter deux fois, **les actions doivent être idempotentes**.
3. **Proxy** : désactiver le buffering pour le SSE.
4. **Purge** des anciens événements.
5. **Authentification** du flux SSE (cookie ou token).
6. **Au-delà d'environ 50 workers**, prévoir PgBouncer : chaque worker ouvre plusieurs connexions Postgres.
