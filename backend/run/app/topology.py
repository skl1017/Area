"""Broker topology used by run-service (ARCHITECTURE.md, "Retries et q.dead").

The retry and dead-letter part is shared by every consumer: its arguments must stay
identical in all services, or RabbitMQ refuses the declaration (PRECONDITION_FAILED).
"""

from typing import NamedTuple

from aio_pika import ExchangeType
from aio_pika.abc import AbstractChannel, AbstractExchange, AbstractQueue

EVENTS = "area.events"
RETRY = "area.retry"
DLX = "area.dlx"

QUEUE = "q.run.events"
BINDING = "run.#"
# user.deleted (user.asyncapi.yaml): purge of a deleted user's runs.
USERS_QUEUE = "q.run.users"
USERS_BINDING = "user.deleted"
DEAD = "q.dead"
# Delay queue for each delivery attempt (envelope `attempt`); beyond: q.dead.
RETRY_QUEUES = {1: "q.retry.5s", 2: "q.retry.30s", 3: "q.retry.5m"}
_TTL_MS = {"q.retry.5s": 5_000, "q.retry.30s": 30_000, "q.retry.5m": 300_000}

_QUORUM = {"x-queue-type": "quorum"}


class Topology(NamedTuple):
    queue: AbstractQueue
    retry: AbstractExchange
    dlx: AbstractExchange


async def declare(
    channel: AbstractChannel, queue_name: str = QUEUE, binding: str = BINDING
) -> Topology:
    """Idempotent: safe at every start, from every replica."""
    events = await channel.declare_exchange(EVENTS, ExchangeType.TOPIC, durable=True)
    retry = await channel.declare_exchange(RETRY, ExchangeType.DIRECT, durable=True)
    dlx = await channel.declare_exchange(DLX, ExchangeType.DIRECT, durable=True)

    for name, ttl in _TTL_MS.items():
        queue = await channel.declare_queue(
            name,
            durable=True,
            arguments=_QUORUM
            | {
                "x-message-ttl": ttl,
                "x-dead-letter-exchange": DLX,
                # Without these two, quorum queues dead-letter at most once.
                "x-dead-letter-strategy": "at-least-once",
                "x-overflow": "reject-publish",
            },
        )
        await queue.bind(retry, routing_key=name)

    dead = await channel.declare_queue(DEAD, durable=True, arguments=_QUORUM)
    await dead.bind(dlx, routing_key=DEAD)

    queue = await channel.declare_queue(queue_name, durable=True, arguments=_QUORUM)
    await queue.bind(events, routing_key=binding)
    # Messages coming back from q.retry.* carry the queue name in their CC header.
    await queue.bind(dlx, routing_key=queue_name)
    return Topology(queue, retry, dlx)
