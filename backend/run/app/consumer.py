"""Consumes q.run.events and turns run.* events into runs / run_steps."""

import asyncio
import json
import logging

from aio_pika import DeliveryMode, Message
from aio_pika.abc import AbstractExchange, AbstractIncomingMessage
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app import store
from app.events import PoisonMessageError, parse
from app.rabbitmq import RabbitMQ
from app.topology import DEAD, QUEUE, RETRY_QUEUES, Topology, declare

log = logging.getLogger("run.consumer")

PREFETCH = 10
_MAX_BACKOFF = 30.0


class RunEventConsumer:
    def __init__(self, rabbitmq: RabbitMQ, sessions: async_sessionmaker[AsyncSession]) -> None:
        self._rabbitmq = rabbitmq
        self._sessions = sessions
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
                self._topology = await declare(channel)
                await self._topology.queue.consume(self._on_message)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                log.warning("cannot consume %s (%r), retry in %.0fs", QUEUE, exc, backoff)
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, _MAX_BACKOFF)
                continue
            log.info("consuming %s", QUEUE)
            await asyncio.Future()

    async def _on_message(self, message: AbstractIncomingMessage) -> None:
        try:
            event = parse(message.body)
        except PoisonMessageError as exc:
            log.error("invalid message %s sent to %s: %s", message.message_id, DEAD, exc)
            await self._forward(message, self._topology.dlx, DEAD, message.body, str(exc))
            return

        try:
            async with self._sessions.begin() as session:
                await store.apply(session, event)
        except PoisonMessageError as exc:
            log.error("rejected message %s sent to %s: %s", message.message_id, DEAD, exc)
            await self._forward(message, self._topology.dlx, DEAD, message.body, str(exc))
            return
        except Exception as exc:
            # Run not created yet, database down, ...: the retry ladder decides.
            await self._retry(message, event.attempt, exc)
            return

        log.info("applied %s run=%s", event.type, event.data.runId)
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
        # CC: once the TTL expires, area.dlx routes the message back to QUEUE only.
        await self._forward(message, self._topology.retry, retry_queue, body, repr(exc), cc=[QUEUE])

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
        headers = {"x-error": reason[:1000], "x-source-queue": QUEUE}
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
