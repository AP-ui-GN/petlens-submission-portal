-- AI classifications, human review, collection numbering, and account recovery.
-- Additive. Existing submission rows and historical storage references stay in place.

ALTER TABLE submissions DROP CONSTRAINT IF EXISTS submissions_collection_code_check;
ALTER TABLE submissions
  ADD CONSTRAINT submissions_collection_code_check
  CHECK (collection_code IN (
    'incoming', 'approved', 'rejected', 'ai_review', 'institutional', 'owner', 'documentation', 'archived'
  ));

INSERT INTO data_collections (code, label, sort_order) VALUES
  ('incoming', '01 — Incoming Submissions', 1),
  ('approved', '02 — Approved Datasets', 2),
  ('rejected', '03 — Rejected / Needs Review', 3),
  ('ai_review', '04 — AI Classification Review', 4),
  ('institutional', '05 — Institutional Datasets', 5),
  ('owner', '06 — Dog Owner Submissions', 6),
  ('documentation', '07 — Research Documentation', 7),
  ('archived', '08 — Archived Datasets', 8)
ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, sort_order = EXCLUDED.sort_order;

INSERT INTO camera_angles (code, label, sort_order) VALUES
  ('multiple', 'Multiple angles', 8),
  ('unknown', 'Unknown', 9)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS organization_type text,
  ADD COLUMN IF NOT EXISTS country text,
  ADD COLUMN IF NOT EXISTS website text,
  ADD COLUMN IF NOT EXISTS research_purpose text,
  ADD COLUMN IF NOT EXISTS estimated_volume text,
  ADD COLUMN IF NOT EXISTS expected_storage text,
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'approved';

ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_approval_status_check;
ALTER TABLE organizations
  ADD CONSTRAINT organizations_approval_status_check
  CHECK (approval_status IN ('pending', 'approved', 'rejected', 'suspended'));

ALTER TABLE portal_accounts
  ADD COLUMN IF NOT EXISTS email_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS failed_login_count int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz;

ALTER TABLE admin_users
  ADD COLUMN IF NOT EXISTS totp_secret_enc bytea,
  ADD COLUMN IF NOT EXISTS totp_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS failed_login_count int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_kind text NOT NULL CHECK (account_kind IN ('admin', 'portal')),
  account_id bigint NOT NULL,
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_model_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT true,
  model_id text NOT NULL DEFAULT 'yolov5n-coco',
  model_version text NOT NULL DEFAULT '7.0',
  high_confidence numeric(4, 3) NOT NULL DEFAULT 0.860,
  medium_confidence numeric(4, 3) NOT NULL DEFAULT 0.550,
  sample_count int NOT NULL DEFAULT 8,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO ai_model_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS video_ai_analyses (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  video_id bigint NOT NULL REFERENCES videos (id),
  status text NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'unavailable')),
  model_id text NOT NULL,
  model_version text NOT NULL,
  inference_method text NOT NULL,
  sample_timestamps_ms int[] NOT NULL DEFAULT '{}',
  camera_angle text,
  camera_angle_confidence numeric(5, 4),
  gait text,
  gait_confidence numeric(5, 4),
  dog_visibility text,
  dog_count int,
  quality text,
  quality_confidence numeric(5, 4),
  overall_confidence numeric(5, 4),
  confidence_band text CHECK (confidence_band IN ('high', 'medium', 'low')),
  suggested_collection text,
  reason text,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS video_ai_analyses_video_idx ON video_ai_analyses (video_id, created_at DESC);
CREATE INDEX IF NOT EXISTS video_ai_analyses_review_idx ON video_ai_analyses (confidence_band, status);

CREATE TABLE IF NOT EXISTS video_ai_frames (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  analysis_id bigint NOT NULL REFERENCES video_ai_analyses (id) ON DELETE CASCADE,
  timestamp_ms int NOT NULL,
  storage_path text,
  blur_score numeric(10, 4),
  brightness numeric(10, 4),
  dog_count int,
  detections jsonb NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS video_classification_reviews (
  video_id bigint PRIMARY KEY REFERENCES videos (id),
  analysis_id bigint REFERENCES video_ai_analyses (id),
  review_status text NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending', 'accepted', 'corrected', 'unusable', 'unknown')),
  human_camera_angle text,
  human_gait text,
  human_quality text,
  notes text NOT NULL DEFAULT '',
  decided_by bigint,
  decided_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS video_classification_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  video_id bigint NOT NULL REFERENCES videos (id),
  actor_type text NOT NULL,
  actor_id text,
  action text NOT NULL,
  before jsonb,
  after jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS video_classification_history_video_idx
  ON video_classification_history (video_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_evaluation_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  model_id text NOT NULL,
  model_version text NOT NULL,
  sample_count int NOT NULL,
  metrics jsonb NOT NULL,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS download_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_type text NOT NULL,
  actor_id text,
  video_public_id text,
  submission_public_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON ai_model_settings, video_ai_analyses, video_ai_frames,
  video_classification_reviews, video_classification_history, ai_evaluation_runs,
  password_reset_tokens, download_events TO petlens_app;
GRANT DELETE ON video_ai_frames, password_reset_tokens TO petlens_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO petlens_app;
