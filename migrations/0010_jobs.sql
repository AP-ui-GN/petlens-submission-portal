CREATE TABLE IF NOT EXISTS jobs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  attempts int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 8,
  run_after timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS jobs_ready_idx ON jobs (status, run_after) WHERE status = 'queued';

CREATE TABLE IF NOT EXISTS storage_daily_usage (
  day date PRIMARY KEY,
  bytes bigint NOT NULL DEFAULT 0
);

CREATE OR REPLACE VIEW v_duplicate_objects AS
SELECT sha256, COUNT(*)::int AS copies
FROM storage_objects
WHERE sha256 IS NOT NULL AND status IN ('stored', 'verified')
GROUP BY sha256
HAVING COUNT(*) > 1;
