CREATE TABLE IF NOT EXISTS admin_users (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email citext NOT NULL UNIQUE,
  display_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'reviewer', 'dataset_user')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_by bigint REFERENCES admin_users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  id_hash bytea PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES admin_users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ip_hash text,
  user_agent text
);

CREATE TABLE IF NOT EXISTS review_decisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint REFERENCES submissions (id),
  video_id bigint REFERENCES videos (id),
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected', 'testing', 'on_hold', 'reopened')),
  reason text,
  decided_by bigint NOT NULL REFERENCES admin_users (id),
  decided_at timestamptz NOT NULL DEFAULT now(),
  relocation jsonb,
  CHECK (num_nonnulls(submission_id, video_id) = 1)
);

DROP TRIGGER IF EXISTS review_decisions_immutable ON review_decisions;
CREATE TRIGGER review_decisions_immutable
  BEFORE UPDATE OR DELETE ON review_decisions
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

CREATE OR REPLACE VIEW v_submission_summary AS
SELECT
  s.id,
  s.public_id,
  s.intake_status,
  s.is_partial,
  COUNT(DISTINCT de.id) AS dog_count,
  COUNT(DISTINCT v.id) AS video_count,
  COUNT(DISTINCT d.id) AS document_count
FROM submissions s
LEFT JOIN dog_entries de ON de.submission_id = s.id
LEFT JOIN videos v ON v.submission_id = s.id AND v.deleted_at IS NULL
LEFT JOIN documents d ON d.submission_id = s.id AND d.deleted_at IS NULL
GROUP BY s.id;

CREATE OR REPLACE VIEW v_video_full AS
SELECT
  v.public_id,
  v.review_status,
  v.client_file_key,
  s.public_id AS submission_public_id,
  so.original_filename,
  so.size_bytes,
  so.mime_type,
  so.provider_object_id,
  so.status AS storage_status
FROM videos v
JOIN submissions s ON s.id = v.submission_id
LEFT JOIN storage_objects so ON so.id = v.storage_object_id;
