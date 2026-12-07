-- hook_db: the same event may arrive several times (webhook retries, overlapping
-- polls, several replicas). Only the first arrival may start a run, and the run
-- message is written to the outbox in the same transaction as the dedup row.
SET client_min_messages = warning;
DROP TABLE IF EXISTS outbox, seen_events;
DROP PROCEDURE IF EXISTS deliver_events;

CREATE TABLE seen_events (
  subscription_id bigint      NOT NULL,
  event_key       text        NOT NULL,
  seen_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subscription_id, event_key)
);

CREATE TABLE outbox (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  routing_key  text        NOT NULL,
  payload      jsonb       NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

-- Delivers events evt-1..evt-n in random order, one transaction per event.
CREATE PROCEDURE deliver_events(n int)
LANGUAGE plpgsql AS $$
DECLARE
  k int;
BEGIN
  FOR k IN SELECT g FROM generate_series(1, n) g ORDER BY random() LOOP
    WITH ins AS (
      INSERT INTO seen_events (subscription_id, event_key)
      VALUES (1, 'evt-' || k)
      ON CONFLICT DO NOTHING
      RETURNING event_key
    )
    INSERT INTO outbox (routing_key, payload)
    SELECT 'workflow.run', jsonb_build_object('subscriptionId', 1, 'eventKey', event_key)
    FROM ins;
    COMMIT;
  END LOOP;
END $$;
