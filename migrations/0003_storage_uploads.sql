CREATE TABLE IF NOT EXISTS storage_containers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint NOT NULL REFERENCES submissions (id),
  kind text NOT NULL CHECK (kind IN ('root', 'videos', 'dataset', 'documents')),
  provider text NOT NULL,
  provider_container_id text,
  display_path text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, kind)
);

CREATE TABLE IF NOT EXISTS storage_objects (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider text NOT NULL,
  provider_object_id text,
  container_id bigint REFERENCES storage_containers (id),
  stored_name text NOT NULL,
  original_filename text NOT NULL,
  size_bytes bigint NOT NULL,
  mime_type text,
  file_extension text,
  md5 bytea,
  sha256 bytea,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'stored', 'verified', 'missing', 'corrupt', 'retired')),
  replaces_object_id bigint REFERENCES storage_objects (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  stored_at timestamptz,
  last_verified_at timestamptz,
  retired_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS storage_objects_provider_uidx
  ON storage_objects (provider, provider_object_id)
  WHERE provider_object_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS storage_objects_sha256_idx ON storage_objects (sha256) WHERE sha256 IS NOT NULL;

CREATE TABLE IF NOT EXISTS upload_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id bigint NOT NULL REFERENCES submissions (id),
  client_file_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('video', 'document', 'archive')),
  storage_object_id bigint UNIQUE REFERENCES storage_objects (id),
  planned_size bigint NOT NULL,
  uploaded_bytes bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'uploading', 'finalizing', 'completed', 'failed', 'expired', 'aborted')),
  provider_state_enc bytea,
  client_md5 bytea,
  attempt_count int NOT NULL DEFAULT 0,
  last_error text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, client_file_key)
);

CREATE INDEX IF NOT EXISTS upload_sessions_expiry_idx ON upload_sessions (status, expires_at);
