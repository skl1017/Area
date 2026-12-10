-- hook_db: polling scheduler shared by several hook-service replicas.
-- Every due subscription must be claimed by exactly one replica.
SET client_min_messages = warning;
DROP TABLE IF EXISTS claims, trigger_subscriptions;
DROP PROCEDURE IF EXISTS claim_loop;

CREATE TABLE trigger_subscriptions (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  next_poll_at timestamptz NOT NULL
);
CREATE INDEX trigger_subscriptions_due ON trigger_subscriptions (next_poll_at);

-- One row per claim: a subscription claimed twice means a duplicate poll.
CREATE TABLE claims (
  sub_id bigint NOT NULL,
  worker text   NOT NULL
);

INSERT INTO trigger_subscriptions (next_poll_at)
SELECT now() - interval '1 minute' FROM generate_series(1, :n);

-- Claims batches of 10 due subscriptions until none is left.
-- skip_locked = false is the naive version: same query without the row lock.
CREATE PROCEDURE claim_loop(worker text, skip_locked boolean)
LANGUAGE plpgsql AS $$
DECLARE
  got int;
BEGIN
  LOOP
    IF skip_locked THEN
      WITH due AS (
        SELECT id FROM trigger_subscriptions
        WHERE next_poll_at <= now()
        ORDER BY next_poll_at
        LIMIT 10
        FOR UPDATE SKIP LOCKED
      ), upd AS (
        UPDATE trigger_subscriptions s
        SET next_poll_at = now() + interval '1 hour'
        FROM due WHERE s.id = due.id
        RETURNING s.id
      )
      INSERT INTO claims SELECT id, worker FROM upd;
    ELSE
      WITH due AS (
        SELECT id FROM trigger_subscriptions
        WHERE next_poll_at <= now()
        ORDER BY next_poll_at
        LIMIT 10
      ), upd AS (
        UPDATE trigger_subscriptions s
        SET next_poll_at = now() + interval '1 hour'
        FROM due WHERE s.id = due.id
        RETURNING s.id
      )
      INSERT INTO claims SELECT id, worker FROM upd;
    END IF;
    GET DIAGNOSTICS got = ROW_COUNT;
    EXIT WHEN got = 0;
    -- Simulates the poll message being published while the rows stay locked.
    PERFORM pg_sleep(0.005);
    COMMIT;
  END LOOP;
  COMMIT;
END $$;
