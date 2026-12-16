# Spike : suivre un événement GitHub dans les files RabbitMQ

## Objectif

Ouvrir une pull request sur ce dépôt et vérifier que le workflow `Handle Issue`
(trigger `github.pull_request_opened`) la traverse : `hook-service` → `q.trigger.poll`
→ `q.workflow.run` → `area.events` → `q.run.events`.

## Résultat

À compléter après l'exécution.

## Temps passé

À compléter.

## Rejouer

```bash
docker compose exec -T rabbitmq rabbitmqctl list_queues name messages_ready messages_unacknowledged consumers
docker compose logs -f hook worker run
```

## Ce qui a été pénible

À compléter.
