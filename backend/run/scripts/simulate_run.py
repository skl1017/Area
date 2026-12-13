"""Publishes the run.* events of a simulated three-node run on area.events.

    python -m scripts.simulate_run [--shuffle] [--user-id UUID] [--delay SECONDS]

--user-id gives the run to that user (the `sub` of their access token), so that
GET /api/v1/runs shows it. --shuffle sends the step events before any run-level
event: run-service retries them through q.retry.5s until run.queued / run.started
have created the run. --delay waits between two messages, to follow the run live
(GET /api/v1/runs/{runId}/events): its id is printed on stderr first.
Run from backend/run (make simulate-run); AMQP_URL as for the service.
"""

import argparse
import asyncio
import json
import os
import sys
import uuid

import aio_pika

from tests.samples import USER_ID, full_run


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--shuffle", action="store_true", help="step events first")
    parser.add_argument(
        "--user-id", type=uuid.UUID, default=uuid.UUID(USER_ID), help="owner of the run"
    )
    parser.add_argument("--delay", type=float, default=0, help="seconds between two messages")
    args = parser.parse_args()

    run_id = str(uuid.uuid4())
    print(f"run {run_id}", file=sys.stderr, flush=True)
    messages = full_run(run_id, str(args.user_id))
    if args.shuffle:
        messages.sort(key=lambda m: not m["type"].startswith("run.step."))

    connection = await aio_pika.connect_robust(os.environ["AMQP_URL"])
    async with connection:
        channel = await connection.channel()  # publisher confirms: on by default
        exchange = await channel.declare_exchange(
            "area.events", aio_pika.ExchangeType.TOPIC, durable=True
        )
        for i, message in enumerate(messages):
            if i and args.delay:
                await asyncio.sleep(args.delay)
            await exchange.publish(
                aio_pika.Message(
                    json.dumps(message).encode(),
                    content_type="application/json",
                    delivery_mode=aio_pika.DeliveryMode.PERSISTENT,
                    message_id=message["messageId"],
                ),
                routing_key=message["type"],
            )
            print(f"published {message['type']:<20} {message['data'].get('nodeId', '')}")
    print(run_id)


if __name__ == "__main__":
    asyncio.run(main())
