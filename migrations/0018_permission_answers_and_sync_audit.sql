CREATE TABLE IF NOT EXISTS submission_permission_answers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint NOT NULL REFERENCES submissions (id),
  permission_key text NOT NULL CHECK (permission_key IN (
    'research', 'ai_development', 'ai_training', 'testing', 'publication'
  )),
  status field_status NOT NULL DEFAULT 'not_provided',
  permission_code text REFERENCES usage_permission_types (code),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, permission_key),
  CHECK ((status = 'provided') = (permission_code IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS video_permission_answers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  video_id bigint NOT NULL REFERENCES videos (id),
  permission_key text NOT NULL CHECK (permission_key IN (
    'research', 'ai_development', 'ai_training', 'testing', 'publication'
  )),
  status field_status NOT NULL DEFAULT 'not_provided',
  permission_code text REFERENCES usage_permission_types (code),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (video_id, permission_key),
  CHECK ((status = 'provided') = (permission_code IS NOT NULL))
);

CREATE OR REPLACE FUNCTION reject_permission_answer_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'recorded permission answers are immutable';
END;
$$;

DROP TRIGGER IF EXISTS submission_permission_answers_immutable ON submission_permission_answers;
CREATE TRIGGER submission_permission_answers_immutable
  BEFORE UPDATE OR DELETE ON submission_permission_answers
  FOR EACH ROW EXECUTE FUNCTION reject_permission_answer_change();

DROP TRIGGER IF EXISTS video_permission_answers_immutable ON video_permission_answers;
CREATE TRIGGER video_permission_answers_immutable
  BEFORE UPDATE OR DELETE ON video_permission_answers
  FOR EACH ROW EXECUTE FUNCTION reject_permission_answer_change();

CREATE TABLE IF NOT EXISTS sheet_sync_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint REFERENCES submissions (id),
  job_id bigint REFERENCES jobs (id),
  status text NOT NULL CHECK (status IN ('started', 'succeeded', 'failed')),
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS job_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id bigint NOT NULL REFERENCES jobs (id),
  attempt int NOT NULL,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO submission_permission_answers (submission_id, permission_key, status)
SELECT s.id, keys.permission_key, 'not_provided'
FROM submissions s
CROSS JOIN (VALUES
  ('research'), ('ai_development'), ('ai_training'), ('testing'), ('publication')
) AS keys(permission_key)
ON CONFLICT (submission_id, permission_key) DO NOTHING;

GRANT SELECT, INSERT ON submission_permission_answers, video_permission_answers, sheet_sync_attempts, job_attempts TO petlens_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO petlens_app;
REVOKE UPDATE, DELETE ON submission_permission_answers, video_permission_answers, sheet_sync_attempts, job_attempts FROM petlens_app;
