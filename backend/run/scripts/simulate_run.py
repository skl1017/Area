"""Publishes the run.* events of a simulated three-node run on area.events.

    python -m scripts.simulate_run [--shuffle] [--user-id UUID]

--user-id gives the run to that user (the `sub` of their access token), so that
GET /api/v1/runs shows it. --shuffle sends the step events before any run-level event: run-service retries
them through q.retry.5s until run.queued / run.started have created the run.
Run from backend/run (make simulate-run); AMQP_URL as for the service.
"""

import argparse
import asyncio
import json
import os
import uuid

import aio_pika

from tests.samples import full_run


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--shuffle", action="store_true", help="step events first")
    parser.add_argument("--user-id", type=uuid.UUID, help="owner of the run")
    args = parser.parse_args()

    run_id = str(uuid.uuid4())
    messages = full_run(run_id)
    if args.user_id:
        for message in messages:
            if "userId" in message["data"]:
                message["data"]["userId"] = str(args.user_id)
    if args.shuffle:
        messages.sort(key=lambda m: not m["type"].startswith("run.step."))

    connection = await aio_pika.connect_robust(os.environ["AMQP_URL"])
    async with connection:
        channel = await connection.channel()  # publisher confirms: on by default
        exchange = await channel.declare_exchange(
            "area.events", aio_pika.ExchangeType.TOPIC, durable=True
        )
        for message in messages:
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
