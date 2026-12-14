import { connect, type ChannelModel, type ConfirmChannel } from "amqplib";
import { AMQP_URL } from "./env.js";
import { log } from "./logger.js";

// The RabbitMQ connection of auth-service, opened on first use and reopened
// after a failure. auth-service only publishes (outbox relay).

const EVENTS_EXCHANGE = "area.events";

// The queues of the consumers of user.deleted, declared here too so that a
// deletion made before a consumer first starts is not dropped
// (doc/api/v0/user.asyncapi.yaml). Same arguments as the consumers.
const USER_DELETED_QUEUES = [
  "q.connector.users",
  "q.workflow.users",
  "q.run.users",
] as const;

let connection: ChannelModel | null = null;
let channel: ConfirmChannel | null = null;

async function declareTopology(ch: ConfirmChannel): Promise<void> {
  await ch.assertExchange(EVENTS_EXCHANGE, "topic", { durable: true });
  for (const queue of USER_DELETED_QUEUES) {
    await ch.assertQueue(queue, {
      durable: true,
      arguments: { "x-queue-type": "quorum" },
    });
    await ch.bindQueue(queue, EVENTS_EXCHANGE, "user.deleted");
  }
}

// A confirm channel with the topology declared. Throws when the broker is
// unreachable or AMQP_URL is empty.
export async function publisher(): Promise<ConfirmChannel> {
  if (channel) return channel;
  if (!AMQP_URL) throw new Error("AMQP_URL is empty");
  const conn = await connect(AMQP_URL);
  try {
    const ch = await conn.createConfirmChannel();
    await declareTopology(ch);
    const reset = (): void => {
      connection = null;
      channel = null;
    };
    conn.on("close", reset);
    conn.on("error", (err) =>
      log("rabbitmq connection error", { reason: err.message }, "warn"),
    );
    ch.on("close", reset);
    ch.on("error", (err) =>
      log("rabbitmq channel error", { reason: err.message }, "warn"),
    );
    connection = conn;
    channel = ch;
    return ch;
  } catch (err) {
    await conn.close().catch(() => undefined);
    throw err;
  }
}

export async function closeRabbitmq(): Promise<void> {
  const conn = connection;
  connection = null;
  channel = null;
  await conn?.close().catch(() => undefined);
}
