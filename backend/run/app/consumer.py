"""Consumers of run-service: q.run.events (run.* → runs / run_steps) and q.run.users
(user.deleted → purge). Both share the retry ladder of ARCHITECTURE.md."""

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable
from typing import Any

from aio_pika import DeliveryMode, Message
from aio_pika.abc import AbstractExchange, AbstractIncomingMessage
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app import store, users
from app.events import PoisonMessageError, parse
from app.rabbitmq import RabbitMQ
from app.topology import (
    BINDING,
    DEAD,
    QUEUE,
    RETRY_QUEUES,
    USERS_BINDING,
    USERS_QUEUE,
    Topology,
    declare,
)

log = logging.getLogger("run.consumer")

PREFETCH = 10
_MAX_BACKOFF = 30.0


class Consumer:
    """Consumes one queue: parse() validates a message, apply() writes it in one
    transaction; then ack, retry or q.dead."""

    def __init__(
        self,
        rabbitmq: RabbitMQ,
        sessions: async_sessionmaker[AsyncSession],
        queue: str,
        binding: str,
        parse: Callable[[bytes], Any],
        apply: Callable[[AsyncSession, Any], Awaitable[None]],
    ) -> None:
        self._rabbitmq = rabbitmq
        self._sessions = sessions
        self._queue = queue
        self._binding = binding
        self._parse = parse
        self._apply = apply
        self._topology: Topology | None = None

    async def run(self) -> None:
        """Consumes until cancelled. The robust connection restores the consumer after
        a broker restart; this loop only covers the first start."""
        backoff = 1.0
        while True:
            try:
                connection = await self._rabbitmq.connection()
                channel = await connection.channel()
                await channel.set_qos(prefetch_count=PREFETCH)
                self._topology = await declare(channel, self._queue, self._binding)
                await self._topology.queue.consume(self._on_message)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                log.warning("cannot consume %s (%r), retry in %.0fs", self._queue, exc, backoff)
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, _MAX_BACKOFF)
                continue
            log.info("consuming %s", self._queue)
            await asyncio.Future()

    async def _on_message(self, message: AbstractIncomingMessage) -> None:
        try:
            event = self._parse(message.body)
        except PoisonMessageError as exc:
            log.error("invalid message %s sent to %s: %s", message.message_id, DEAD, exc)
            await self._forward(message, self._topology.dlx, DEAD, message.body, str(exc))
            return

        try:
            async with self._sessions.begin() as session:
                await self._apply(session, event)
        except PoisonMessageError as exc:
            log.error("rejected message %s sent to %s: %s", message.message_id, DEAD, exc)
            await self._forward(message, self._topology.dlx, DEAD, message.body, str(exc))
            return
        except Exception as exc:
            # Run not created yet, database down, ...: the retry ladder decides.
            await self._retry(message, event.attempt, exc)
            return

        log.info("applied %s message=%s", event.type, message.message_id)
        await message.ack()

    async def _retry(self, message: AbstractIncomingMessage, attempt: int, exc: Exception) -> None:
        envelope = json.loads(message.body)
        retry_queue = RETRY_QUEUES.get(attempt)
        if retry_queue is None:
            log.error("message %s gave up after %d attempts: %r", message.message_id, attempt, exc)
            await self._forward(message, self._topology.dlx, DEAD, message.body, repr(exc))
            return
        log.warning("message %s retried through %s: %r", message.message_id, retry_queue, exc)
        envelope["attempt"] = attempt + 1
        body = json.dumps(envelope).encode()
        # CC: once the TTL expires, area.dlx routes the message back to this queue only.
        await self._forward(
            message, self._topology.retry, retry_queue, body, repr(exc), cc=[self._queue]
        )

    async def _forward(
        self,
        message: AbstractIncomingMessage,
        exchange: AbstractExchange,
        routing_key: str,
        body: bytes,
        reason: str,
        cc: list[str] | None = None,
    ) -> None:
        """Publishes with confirm, then acks the original. If the publish fails, the
        original is requeued: it is never lost."""
        headers = {"x-error": reason[:1000], "x-source-queue": self._queue}
        if cc:
            headers["CC"] = cc
        try:
            await exchange.publish(
                Message(
                    body,
                    content_type="application/json",
                    delivery_mode=DeliveryMode.PERSISTENT,
                    message_id=message.message_id,
                    headers=headers,
                ),
                routing_key=routing_key,
            )
        except Exception:
            log.exception("cannot publish %s to %s", message.message_id, routing_key)
            await message.nack(requeue=True)
            return
        await message.ack()


def run_event_consumer(rabbitmq: RabbitMQ, sessions: async_sessionmaker[AsyncSession]) -> Consumer:
    return Consumer(rabbitmq, sessions, QUEUE, BINDING, parse, store.apply)


def user_event_consumer(rabbitmq: RabbitMQ, sessions: async_sessionmaker[AsyncSession]) -> Consumer:
    return Consumer(rabbitmq, sessions, USERS_QUEUE, USERS_BINDING, users.parse, users.purge)
