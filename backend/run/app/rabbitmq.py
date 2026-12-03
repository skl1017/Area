import asyncio

import aio_pika
from aio_pika.abc import AbstractRobustConnection

CHECK_TIMEOUT = 2.0


class RabbitMQ:
    """Lazily created robust connection; reconnects on demand."""

    def __init__(self, url: str, timeout: float = CHECK_TIMEOUT) -> None:
        self._url = url
        self._timeout = timeout
        self._connection: AbstractRobustConnection | None = None
        self._lock = asyncio.Lock()

    async def check(self) -> None:
        async with self._lock:
            if self._connection is None or self._connection.is_closed:
                self._connection = await aio_pika.connect_robust(self._url, timeout=self._timeout)
            # Probe the live connection: fails if the broker went away.
            channel = await self._connection.channel()
            await channel.close()

    async def close(self) -> None:
        if self._connection is not None:
            await self._connection.close()
