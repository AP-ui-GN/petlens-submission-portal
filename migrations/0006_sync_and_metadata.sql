CREATE TABLE IF NOT EXISTS video_technical_metadata (
  video_id bigint PRIMARY KEY REFERENCES videos (id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'unsupported')),
  duration_ms bigint,
  width int,
  height int,
  frame_rate_num int,
  frame_rate_den int,
  fps_average numeric(8, 3),
  video_codec text,
  audio_codec text,
  container_format text,
  bit_rate bigint,
  rotation_degrees int,
  source_sha256 bytea,
  extractor text,
  extractor_version text,
  raw jsonb,
  extracted_at timestamptz,
  last_error text
);

CREATE TABLE IF NOT EXISTS sheet_sync_state (
  entity_type text NOT NULL,
  entity_id bigint NOT NULL,
  tab text NOT NULL,
  desired_version bigint NOT NULL DEFAULT 1,
  synced_version bigint NOT NULL DEFAULT 0,
  row_hash bytea,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'syncing', 'synced', 'failed')),
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  last_error text,
  last_synced_at timestamptz,
  PRIMARY KEY (entity_type, entity_id, tab)
);

CREATE INDEX IF NOT EXISTS sheet_sync_pending_idx
  ON sheet_sync_state (status, next_attempt_at)
  WHERE status <> 'synced';

CREATE OR REPLACE FUNCTION bump_row_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.row_version = COALESCE(OLD.row_version, 0) + 1;
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS submissions_row_version ON submissions;
CREATE TRIGGER submissions_row_version
  BEFORE UPDATE ON submissions
  FOR EACH ROW EXECUTE FUNCTION bump_row_version();
