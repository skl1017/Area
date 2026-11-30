# Spike RabbitMQ (Go + amqp091-go)

Objectif : montrer en pratique qu'une file RabbitMQ couvre les besoins d'exécution des workflows : ack, crash d'un worker, retry, DLQ, redémarrage du broker. Ce spike sert de preuve pour le rapport back-end et l'ADR RabbitMQ.

Librairie : [`github.com/rabbitmq/amqp091-go`](https://github.com/rabbitmq/amqp091-go) v1.17 (client officiel). Image : `rabbitmq:4-management`.

## Contenu

- `producer/` : publie des jobs `workflow.run` en message persistant, avec publisher confirms. `-node ok|slow|flaky|fail`, `-n <nombre>`.
- `worker/` : consomme `workflow.run` en ack manuel avec `prefetch=1`, exécute un faux node, envoie les échecs en retry puis en DLQ, et se reconnecte seul.
- `common/` : topologie (déclarée par le producer et par le worker) et helpers.
- `compose.yml` : RabbitMQ (interface sur http://localhost:15672, `area` / `area`), 2 workers, et le producer (profil `tools`).

Faux nodes :

| node    | comportement                                     |
|---------|--------------------------------------------------|
| `ok`    | réussit en 0,5 s                                 |
| `slow`  | réussit en 15 s (pour avoir le temps de tuer le worker) |
| `flaky` | échoue aux 2 premières tentatives, puis réussit  |
| `fail`  | échoue toujours                                  |

### Topologie

```
                         ┌──────────────► workflow.run   (quorum) ──► workers
                         │                     ▲
producer ──► workflow ───┤                     │ dead-letter après TTL 5 s
           (direct)      ├──────────────► workflow.retry (quorum, TTL 5 s)
                         │
                         └──────────────► workflow.dlq   (quorum)
```

Toutes les queues sont de type **quorum** (répliquées, durables).

Quand un node échoue, le worker republie le message dans `workflow.retry` avec un en-tête `x-attempt` incrémenté, attend le confirm du broker, puis ack l'original. Le message reste 5 s dans `workflow.retry`, puis RabbitMQ le renvoie seul dans `workflow.run` (TTL + dead-letter exchange). Après `MaxAttempts = 3` exécutions, le worker publie le message dans `workflow.dlq` avec la dernière erreur dans `x-last-error`.

## Lancer

```sh
docker compose up -d --build
docker compose logs -f worker                     # dans un autre terminal
docker compose run --rm producer -node ok -n 3    # publier des jobs
```

État des queues en temps réel :

```sh
docker exec rabbitmq rabbitmqctl list_queues name messages_ready messages_unacknowledged
```

## Les 5 scénarios

### 1. Chemin normal ✅

```sh
docker compose run --rm producer -node ok -n 3
```

Les 3 jobs sont répartis entre les 2 workers, exécutés puis ackés. `workflow.run` est vide à la fin.

```
[1932e73340ff] job=ok-1796052721-0 node=ok attempt=1/3 redelivered=false
[92d1d6acc149] job=ok-1796052721-1 node=ok attempt=1/3 redelivered=false
[92d1d6acc149] job=ok-1796052721-1 done, acked
[1932e73340ff] job=ok-1796052721-0 done, acked
[1932e73340ff] job=ok-1796052721-2 node=ok attempt=1/3 redelivered=false
[1932e73340ff] job=ok-1796052721-2 done, acked
```

![Queues après le chemin normal](docs/1-normal.png)

### 2. Crash du worker en plein traitement ✅

```sh
docker compose run --rm producer -node slow
docker compose logs worker | grep slow     # repérer le worker qui a pris le job
docker kill rabbitmq-worker-1              # le tuer pendant les 15 s
```

Le job n'était pas acké, donc RabbitMQ le remet dans la queue dès que la connexion du worker tué tombe. L'autre worker le reprend avec `redelivered=true` moins d'une seconde après.

```
worker-1 | 15:32:15 [92d1d6acc149] job=slow-1796052735-0 node=slow attempt=1/3 redelivered=false
            (docker kill worker-1)
worker-2 | 15:32:16 [1932e73340ff] job=slow-1796052735-0 node=slow attempt=1/3 redelivered=true
worker-2 | 15:32:31 [1932e73340ff] job=slow-1796052735-0 done, acked
```

Relancer ensuite le worker tué : `docker compose up -d worker`.

![Message unacked pendant le crash](docs/2-crash.png)

### 3. Échec temporaire ✅

```sh
docker compose run --rm producer -node flaky
```

Le job passe deux fois par `workflow.retry`, attend 5 s à chaque fois, et réussit à la 3e tentative. Les tentatives ne sont pas forcément prises par le même worker.

```
15:32:44 [1932e73340ff] job=flaky-… attempt=1/3
15:32:44 [1932e73340ff] job=flaky-… failed (temporary failure 1/2) -> workflow.retry, retry in 5000ms
15:32:49 [92d1d6acc149] job=flaky-… attempt=2/3
15:32:50 [92d1d6acc149] job=flaky-… failed (temporary failure 2/2) -> workflow.retry, retry in 5000ms
15:32:55 [1932e73340ff] job=flaky-… attempt=3/3
15:32:55 [1932e73340ff] job=flaky-… done, acked
```

![Message dans workflow.retry](docs/3-retry.png)

### 4. Échec définitif ✅

```sh
docker compose run --rm producer -node fail
```

Après 3 tentatives (avec 2 passages par le retry), le job arrive dans `workflow.dlq`. On le voit dans l'interface : page de la queue `workflow.dlq`, section « Get messages ». Les en-têtes donnent le nombre de tentatives et la dernière erreur.

```
15:33:02 [92d1d6acc149] job=fail-… attempt=1/3
15:33:03 [92d1d6acc149] job=fail-… failed (permanent failure) -> workflow.retry
15:33:08 [1932e73340ff] job=fail-… attempt=2/3
15:33:08 [1932e73340ff] job=fail-… failed (permanent failure) -> workflow.retry
15:33:13 [92d1d6acc149] job=fail-… attempt=3/3
15:33:14 [92d1d6acc149] job=fail-… failed (permanent failure), max attempts reached -> workflow.dlq
```

Message dans la DLQ : `{"id":"fail-1796052782-0","node":"fail"}`, en-têtes `x-attempt: 3`, `x-last-error: permanent failure`.

![Message dans la DLQ](docs/4-dlq.png)

### 5. Redémarrage de RabbitMQ ✅ (avec une réserve)

```sh
docker compose run --rm producer -node slow -n 6
docker restart rabbitmq
```

- **Messages conservés** : `workflow.run` contient bien les 6 messages après le redémarrage (les 4 en attente et les 2 qui étaient en cours).
- **Reconnexion automatique** : les deux workers se reconnectent seuls 2 s après la coupure et reprennent la consommation. Tous les jobs finissent ackés.
- ⚠️ **Double exécution** : les 2 jobs en cours au moment de la coupure ont été exécutés jusqu'au bout. Leur ack a échoué parce que le canal était fermé, et RabbitMQ les a redistribués, donc ils ont été **exécutés deux fois**.

```
15:33:21 [1932e73340ff] job=slow-…-0 node=slow attempt=1/3 redelivered=false
            (docker restart rabbitmq)
15:33:37 [1932e73340ff] connection lost (CONNECTION_FORCED - broker forced connection closure with reason 'shutdown'), reconnecting in 2s
15:33:37 [1932e73340ff] job=slow-…-0 done but ack failed: channel/connection is not open
15:33:39 [1932e73340ff] connected, consuming workflow.run
15:33:39 [1932e73340ff] job=slow-…-0 node=slow attempt=1/3 redelivered=true
15:33:54 [1932e73340ff] job=slow-…-0 done, acked
```

C'est le fonctionnement normal de RabbitMQ : la livraison est garantie **au moins une fois**, pas exactement une fois. Les nodes doivent donc être **idempotents** (clé de déduplication par job ou par exécution), ou il faut vérifier `redelivered=true` avant de refaire une action qui a des effets de bord.

![Queues après le redémarrage](docs/5-restart.png)

## Ce qui a été pénible avec amqp091-go

1. **Pas de reconnexion automatique.** La librairie ne fait que le protocole. La boucle de reconnexion est à écrire soi-même : `NotifyClose`, nouvelle connexion, nouveaux canaux, re-déclaration de la topologie, nouveau `Consume`. C'est environ 30 lignes dans `worker/main.go`, à mettre dans un package commun pour le vrai projet.
2. **Publisher confirms verbeux.** Il faut passer le canal en mode confirm, publier avec `PublishWithDeferredConfirmWithContext`, puis attendre avec `WaitContext`. Sans ça, une publication peut être perdue sans aucune erreur.
3. **Coupure détectée en retard.** Le worker traite le job dans la boucle de consommation, donc il ne voit la coupure qu'à la fin du job, ce qui donne la double exécution du scénario 5. Traiter le job dans une goroutine aide à voir la coupure plus tôt, mais l'ack reste impossible : il doit passer par le canal qui a reçu le message, et ce canal est mort.
4. **Rien d'intégré pour le retry.** Pas de délai ni de backoff dans le client ou dans RabbitMQ de base : il faut combiner queue de retry, TTL et dead-letter exchange. Un TTL par queue donne un délai fixe ; pour un backoff exponentiel, il faut plusieurs queues de retry ou le plugin `delayed-message-exchange`.
5. **Piège des quorum queues.** Par défaut, leur dead-lettering est « au plus une fois », donc un message peut être perdu au passage retry → run. Il faut ajouter `x-dead-letter-strategy: at-least-once` et `x-overflow: reject-publish` sur `workflow.retry`. Ce n'est pas évident dans la doc.
6. **En-têtes typés.** Les valeurs de `amqp.Table` reviennent en `int32`, `int64`, etc. selon la façon dont elles ont été publiées, d'où le `switch` sur le type dans `common.Attempt`.
7. **Stats en retard.** Les compteurs de l'interface et de `rabbitmqctl` ont quelques secondes de retard sur les quorum queues. Pendant les tests, `unacked=1` s'affichait encore après l'ack. Il faut en tenir compte avant de conclure.

À savoir, même si je ne l'ai pas rencontré pendant le spike :
- Les arguments d'une queue ne peuvent plus être changés après sa création : la re-déclarer avec d'autres arguments renvoie `PRECONDITION_FAILED`. Il faut supprimer la queue ou passer par une policy.
- Dans `compose.yml`, `hostname: rabbitmq` est obligatoire. Sans lui, le nom du nœud change à chaque recréation du conteneur, et RabbitMQ repart avec un dossier de données vide.

## Observabilité : pas d'historique par message

L'interface de RabbitMQ ne montre pas de journal par message. Un message n'existe que tant qu'il est dans une queue : une fois acké, il est supprimé sans laisser de trace. L'interface donne :

- **des compteurs et des débits** : messages prêts, en cours (unacked), messages par seconde publiés, livrés, ackés ;
- **les messages encore présents**, via « Get messages » sur la page d'une queue. C'est pour ça qu'on voit le message du scénario 4 dans la DLQ, mais plus rien des jobs qui ont réussi.

Outils de débogage côté RabbitMQ, à ne pas utiliser comme historique :

- **Firehose / plugin `rabbitmq_tracing`** : copie chaque message publié et livré vers un fichier de trace. Coûteux, donc à activer seulement le temps d'un diagnostic.
- **Queues de type stream** : elles gardent les messages après lecture, mais c'est un autre modèle (pas de retry ni de DLQ de la même façon), donc pas adapté à une file de jobs.

**Recommandation pour AREA :** garder l'historique d'exécution **en base, écrit par le worker**. Une ligne par exécution de workflow (statut, tentative, erreur, dates), mise à jour à chaque étape. On en a besoin de toute façon pour montrer aux utilisateurs ce que leurs workflows ont fait. Ça règle aussi la double exécution du scénario 5 : avant de lancer un job, le worker regarde si l'exécution est déjà marquée terminée. Chacun son rôle : RabbitMQ transporte les jobs, la base garde l'historique, les logs du worker servent au débogage.

## Conclusion

Les 5 scénarios passent. RabbitMQ couvre les besoins : ack manuel, reprise après crash, retry avec délai, DLQ consultable, persistance des messages au redémarrage. Le coût est surtout du code d'infrastructure côté client (reconnexion, confirms, retry), à écrire une fois dans un package commun. La contrainte de conception à retenir pour l'ADR : la livraison au moins une fois oblige à rendre l'exécution des nodes idempotente.
