import asyncio

import aio_pika
from aio_pika.abc import AbstractRobustConnection

CHECK_TIMEOUT = 2.0


class RabbitMQ:
    """The service's only broker connection: created lazily, robust (reconnects and
    restores its channels, queues and consumers)."""

    def __init__(self, url: str, timeout: float = CHECK_TIMEOUT) -> None:
        self._url = url
        self._timeout = timeout
        self._connection: AbstractRobustConnection | None = None
        self._lock = asyncio.Lock()

    async def connection(self) -> AbstractRobustConnection:
        async with self._lock:
            if self._connection is None or self._connection.is_closed:
                self._connection = await aio_pika.connect_robust(self._url, timeout=self._timeout)
            return self._connection

    async def check(self) -> None:
        connection = await self.connection()
        # Probe the live connection: fails if the broker went away.
        channel = await connection.channel()
        await channel.close()

    async def close(self) -> None:
        if self._connection is not None:
            await self._connection.close()
