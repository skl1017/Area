import { asc, inArray, isNull } from "drizzle-orm";
import { db } from "./drizzle.js";
import { log } from "./logger.js";
import { publisher } from "./rabbitmq.js";
import { outbox } from "../db/schema.js";

const INTERVAL_MS = 1000;
const BATCH_SIZE = 100;

type Publish = (
  exchange: string,
  routingKey: string,
  payload: unknown,
) => Promise<void>;

// Persistent message, confirmed by the broker before the row is marked sent.
const publishToRabbitmq: Publish = async (exchange, routingKey, payload) => {
  const ch = await publisher();
  ch.publish(exchange, routingKey, Buffer.from(JSON.stringify(payload)), {
    persistent: true,
    contentType: "application/json",
  });
  await ch.waitForConfirms();
};

// Publishes the pending rows, oldest first, and marks them sent. The rows stay
// locked until then, so that several replicas never publish the same row;
// a failure rolls back and the batch is retried on the next tick
// (at-least-once). Returns the number of rows published.
export async function relayOnce(
  publish: Publish = publishToRabbitmq,
): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(outbox)
      .where(isNull(outbox.sentAt))
      .orderBy(asc(outbox.createdAt))
      .limit(BATCH_SIZE)
      .for("update", { skipLocked: true });
    for (const row of rows) {
      await publish(row.exchange, row.routingKey, row.payload);
    }
    if (rows.length > 0) {
      await tx
        .update(outbox)
        .set({ sentAt: new Date() })
        .where(
          inArray(
            outbox.id,
            rows.map((r) => r.id),
          ),
        );
    }
    return rows.length;
  });
}

let timer: NodeJS.Timeout | null = null;

export function startOutboxRelay(): void {
  const tick = async (): Promise<void> => {
    try {
      await relayOnce();
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log("outbox relay failed, retrying", { reason }, "warn");
    }
    if (timer) timer = setTimeout(tick, INTERVAL_MS);
  };
  timer = setTimeout(tick, INTERVAL_MS);
}

export function stopOutboxRelay(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}
