ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS lease_owner text,
  ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz;

CREATE INDEX IF NOT EXISTS jobs_lease_idx
  ON jobs (status, lease_expires_at)
  WHERE status = 'running';

GRANT SELECT, INSERT, UPDATE ON jobs TO petlens_app;
