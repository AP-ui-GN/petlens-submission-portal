-- Independent storage, portal accounts, collections, and owner submissions.
-- Additive only. Existing submission rows stay in place.

ALTER TABLE admin_users
  ADD COLUMN IF NOT EXISTS password_hash text;

ALTER TABLE submissions
  ADD COLUMN IF NOT EXISTS submission_kind text NOT NULL DEFAULT 'research',
  ADD COLUMN IF NOT EXISTS owner_category text,
  ADD COLUMN IF NOT EXISTS collection_code text NOT NULL DEFAULT 'incoming',
  ADD COLUMN IF NOT EXISTS storage_custody text NOT NULL DEFAULT 'petlens';

ALTER TABLE submissions DROP CONSTRAINT IF EXISTS submissions_submission_kind_check;
ALTER TABLE submissions
  ADD CONSTRAINT submissions_submission_kind_check
  CHECK (submission_kind IN ('research', 'owner'));

ALTER TABLE submissions DROP CONSTRAINT IF EXISTS submissions_owner_category_check;
ALTER TABLE submissions
  ADD CONSTRAINT submissions_owner_category_check
  CHECK (
    owner_category IS NULL
    OR owner_category IN ('walking_gait', 'running_movement', 'mobility_observation', 'other_video')
  );

ALTER TABLE submissions DROP CONSTRAINT IF EXISTS submissions_collection_code_check;
ALTER TABLE submissions
  ADD CONSTRAINT submissions_collection_code_check
  CHECK (collection_code IN (
    'incoming', 'approved', 'rejected', 'documentation', 'institutional', 'owner', 'archived'
  ));

ALTER TABLE submissions DROP CONSTRAINT IF EXISTS submissions_storage_custody_check;
ALTER TABLE submissions
  ADD CONSTRAINT submissions_storage_custody_check
  CHECK (storage_custody IN ('petlens', 'institutional'));

CREATE TABLE IF NOT EXISTS data_collections (
  code text PRIMARY KEY,
  label text NOT NULL,
  sort_order int NOT NULL
);

INSERT INTO data_collections (code, label, sort_order) VALUES
  ('incoming', '01 — Incoming Submissions', 1),
  ('approved', '02 — Approved Datasets', 2),
  ('rejected', '03 — Rejected / Needs Review', 3),
  ('documentation', '04 — Research Documentation', 4),
  ('institutional', '05 — Institutional Datasets', 5),
  ('owner', '06 — Dog Owner Submissions', 6),
  ('archived', '07 — Archived Datasets', 7)
ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, sort_order = EXCLUDED.sort_order;

CREATE TABLE IF NOT EXISTS portal_accounts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email citext NOT NULL UNIQUE,
  full_name text NOT NULL,
  password_hash text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('researcher', 'owner')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);

CREATE TABLE IF NOT EXISTS portal_sessions (
  id_hash bytea PRIMARY KEY,
  account_id bigint NOT NULL REFERENCES portal_accounts (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS organization_memberships (
  organization_id bigint NOT NULL REFERENCES organizations (id),
  account_id bigint NOT NULL REFERENCES portal_accounts (id),
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'manager')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, account_id)
);

CREATE TABLE IF NOT EXISTS owner_submission_details (
  submission_id bigint PRIMARY KEY REFERENCES submissions (id),
  dog_name text NOT NULL,
  breed text,
  breed_status text NOT NULL DEFAULT 'not_provided',
  age_text text,
  age_status text NOT NULL DEFAULT 'not_provided',
  weight_text text,
  weight_status text NOT NULL DEFAULT 'not_provided',
  movement text,
  movement_status text NOT NULL DEFAULT 'not_provided',
  surface text,
  surface_status text NOT NULL DEFAULT 'not_provided',
  camera_angle text,
  camera_angle_status text NOT NULL DEFAULT 'not_provided',
  recorded_on text,
  recorded_on_status text NOT NULL DEFAULT 'not_provided',
  slow_motion text,
  slow_motion_status text NOT NULL DEFAULT 'not_provided',
  observations text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS upload_parts (
  upload_session_id uuid NOT NULL REFERENCES upload_sessions (id),
  part_number int NOT NULL CHECK (part_number > 0),
  etag text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  sha256 bytea,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (upload_session_id, part_number)
);

CREATE TABLE IF NOT EXISTS institutional_connections (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id bigint NOT NULL REFERENCES organizations (id),
  kind text NOT NULL CHECK (kind IN ('s3', 'manifest')),
  label text NOT NULL,
  endpoint text,
  bucket text,
  prefix text,
  credentials_enc bytea,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS storage_import_records (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id bigint NOT NULL REFERENCES organizations (id),
  submission_id bigint REFERENCES submissions (id),
  connection_id bigint REFERENCES institutional_connections (id),
  source_label text NOT NULL,
  custody text NOT NULL CHECK (custody IN ('petlens', 'institutional')),
  status text NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
  file_count int NOT NULL DEFAULT 0,
  message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS submissions_collection_idx ON submissions (collection_code, created_at);
CREATE INDEX IF NOT EXISTS submissions_kind_idx ON submissions (submission_kind, created_at);
CREATE INDEX IF NOT EXISTS portal_sessions_account_idx ON portal_sessions (account_id, expires_at);

GRANT SELECT ON data_collections TO petlens_app;
GRANT SELECT, INSERT, UPDATE ON portal_accounts, portal_sessions, organization_memberships,
  owner_submission_details, upload_parts, institutional_connections, storage_import_records TO petlens_app;
GRANT DELETE ON portal_sessions, upload_parts TO petlens_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO petlens_app;
