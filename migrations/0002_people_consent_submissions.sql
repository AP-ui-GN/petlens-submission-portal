CREATE TABLE IF NOT EXISTS researchers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email citext NOT NULL UNIQUE,
  full_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS organizations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  name_normalized text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS usage_permission_types (
  code text PRIMARY KEY,
  label text NOT NULL,
  description text,
  allows_dataset_access boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS submissions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  year int NOT NULL,
  seq_in_year int NOT NULL,
  public_id text GENERATED ALWAYS AS (
    'PL-' || year::text || '-' || lpad(seq_in_year::text, GREATEST(4, length(seq_in_year::text)), '0')
  ) STORED UNIQUE,
  researcher_id bigint NOT NULL REFERENCES researchers (id),
  organization_id bigint NOT NULL REFERENCES organizations (id),
  idempotency_key uuid NOT NULL UNIQUE,
  access_token_hash bytea NOT NULL,
  field_of_research text NOT NULL,
  research_details text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  default_usage_permission_code text REFERENCES usage_permission_types (code),
  default_usage_permission_status field_status NOT NULL DEFAULT 'not_provided',
  intake_status text NOT NULL DEFAULT 'draft'
    CHECK (intake_status IN ('draft', 'uploading', 'finalizing', 'finalized', 'abandoned')),
  is_partial boolean NOT NULL DEFAULT false,
  planned_file_count int,
  planned_bytes bigint,
  reserved_bytes bigint NOT NULL DEFAULT 0,
  stored_bytes bigint NOT NULL DEFAULT 0,
  finalized_at timestamptz,
  row_version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (year, seq_in_year),
  CHECK ((default_usage_permission_status = 'provided') = (default_usage_permission_code IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS submissions_researcher_idx ON submissions (researcher_id);
CREATE INDEX IF NOT EXISTS submissions_status_idx ON submissions (intake_status, created_at);

CREATE TABLE IF NOT EXISTS consent_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  version_label text NOT NULL UNIQUE,
  body_text text NOT NULL,
  body_sha256 bytea NOT NULL,
  effective_from timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz,
  created_by bigint
);

CREATE OR REPLACE FUNCTION reject_consent_body_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.body_text IS DISTINCT FROM OLD.body_text OR NEW.body_sha256 IS DISTINCT FROM OLD.body_sha256 THEN
    RAISE EXCEPTION 'consent text is immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS consent_versions_immutable_body ON consent_versions;
CREATE TRIGGER consent_versions_immutable_body
  BEFORE UPDATE ON consent_versions
  FOR EACH ROW EXECUTE FUNCTION reject_consent_body_change();

CREATE TABLE IF NOT EXISTS consent_records (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint NOT NULL REFERENCES submissions (id),
  consent_version_id bigint NOT NULL REFERENCES consent_versions (id),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  accepted_name text NOT NULL,
  accepted_email citext NOT NULL,
  body_sha256 bytea NOT NULL,
  client_context jsonb,
  UNIQUE (submission_id, consent_version_id)
);

DROP TRIGGER IF EXISTS consent_records_immutable ON consent_records;
CREATE TRIGGER consent_records_immutable
  BEFORE UPDATE OR DELETE ON consent_records
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

INSERT INTO consent_versions (version_label, body_text, body_sha256)
SELECT 'placeholder-not-for-production', body, digest(body, 'sha256')
FROM (
  SELECT 'Placeholder consent text. PetLens has not supplied the approved wording yet. This version must not be used in production.' AS body
) AS source
WHERE NOT EXISTS (
  SELECT 1 FROM consent_versions WHERE version_label = 'placeholder-not-for-production'
);
