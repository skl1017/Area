-- run_db: a finished run is history (SYS-OBS). The database itself refuses to
-- rewrite or delete it, whatever the service code does.
SET client_min_messages = warning;
DROP TABLE IF EXISTS runs;
DROP FUNCTION IF EXISTS forbid_finished_run_change;

CREATE TABLE runs (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  status      text NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  finished_at timestamptz
);

CREATE FUNCTION forbid_finished_run_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('succeeded', 'failed') THEN
    RAISE EXCEPTION 'run % is finished and cannot be changed', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER runs_finished_are_immutable
BEFORE UPDATE OR DELETE ON runs
FOR EACH ROW EXECUTE FUNCTION forbid_finished_run_change();

INSERT INTO runs (status) VALUES ('running');
