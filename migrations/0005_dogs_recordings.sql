CREATE TABLE IF NOT EXISTS dogs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id text GENERATED ALWAYS AS (
    'DOG-' || lpad(id::text, GREATEST(6, length(id::text)), '0')
  ) STORED UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'merged', 'withdrawn')),
  merged_into_dog_id bigint REFERENCES dogs (id),
  confirmed_breed text,
  created_from_entry_id bigint,
  row_version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'merged') = (merged_into_dog_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS dog_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint NOT NULL REFERENCES submissions (id),
  dog_id bigint NOT NULL REFERENCES dogs (id),
  client_ref uuid NOT NULL,
  researcher_label text,
  breed_reported text,
  breed_reported_status field_status NOT NULL DEFAULT 'not_provided',
  age_months int,
  age_months_status field_status NOT NULL DEFAULT 'not_provided',
  weight_kg numeric(6, 2),
  weight_kg_status field_status NOT NULL DEFAULT 'not_provided',
  claimed_dog_public_id text,
  notes text,
  row_version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, client_ref),
  CHECK ((breed_reported_status = 'provided') = (breed_reported IS NOT NULL)),
  CHECK ((age_months_status = 'provided') = (age_months IS NOT NULL)),
  CHECK ((weight_kg_status = 'provided') = (weight_kg IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS dog_entries_dog_idx ON dog_entries (dog_id);

CREATE TABLE IF NOT EXISTS dog_match_candidates (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dog_entry_id bigint NOT NULL REFERENCES dog_entries (id),
  candidate_dog_id bigint NOT NULL REFERENCES dogs (id),
  signal text NOT NULL CHECK (signal IN ('claimed_id', 'same_researcher_label', 'same_researcher_attributes', 'admin_search')),
  detail jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
  decided_by bigint,
  decided_at timestamptz,
  UNIQUE (dog_entry_id, candidate_dog_id)
);

CREATE INDEX IF NOT EXISTS dog_match_pending_idx ON dog_match_candidates (status) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS archives (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id bigint NOT NULL REFERENCES submissions (id),
  storage_object_id bigint UNIQUE REFERENCES storage_objects (id),
  client_file_key text NOT NULL,
  status text NOT NULL DEFAULT 'uploaded'
    CHECK (status IN ('uploaded', 'inspecting', 'extracted', 'rejected', 'failed')),
  entry_count int,
  expanded_bytes bigint,
  plan jsonb,
  inspection jsonb,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, client_file_key)
);

CREATE TABLE IF NOT EXISTS videos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id text GENERATED ALWAYS AS (
    'VID-' || lpad(id::text, GREATEST(6, length(id::text)), '0')
  ) STORED UNIQUE,
  submission_id bigint NOT NULL REFERENCES submissions (id),
  dog_entry_id bigint REFERENCES dog_entries (id),
  storage_object_id bigint UNIQUE REFERENCES storage_objects (id),
  source_archive_id bigint REFERENCES archives (id),
  archive_entry_path text,
  client_file_key text NOT NULL,
  recorded_on date,
  recorded_on_status field_status NOT NULL DEFAULT 'not_provided',
  surface_code text REFERENCES surface_types (code),
  surface_status field_status NOT NULL DEFAULT 'not_provided',
  camera_angle_code text REFERENCES camera_angles (code),
  camera_angle_status field_status NOT NULL DEFAULT 'not_provided',
  gait_type_code text REFERENCES gait_types (code),
  gait_type_status field_status NOT NULL DEFAULT 'not_provided',
  is_slow_motion boolean,
  is_slow_motion_status field_status NOT NULL DEFAULT 'not_provided',
  usage_permission_code text REFERENCES usage_permission_types (code),
  usage_permission_status field_status NOT NULL DEFAULT 'not_provided',
  review_status text NOT NULL DEFAULT 'incoming'
    CHECK (review_status IN ('incoming', 'approved', 'rejected', 'testing', 'on_hold')),
  notes text,
  deleted_at timestamptz,
  row_version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, client_file_key),
  CHECK ((recorded_on_status = 'provided') = (recorded_on IS NOT NULL)),
  CHECK ((surface_status = 'provided') = (surface_code IS NOT NULL)),
  CHECK ((camera_angle_status = 'provided') = (camera_angle_code IS NOT NULL)),
  CHECK ((gait_type_status = 'provided') = (gait_type_code IS NOT NULL)),
  CHECK ((is_slow_motion_status = 'provided') = (is_slow_motion IS NOT NULL)),
  CHECK ((usage_permission_status = 'provided') = (usage_permission_code IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS videos_submission_idx ON videos (submission_id);
CREATE INDEX IF NOT EXISTS videos_review_idx ON videos (review_status);

CREATE TABLE IF NOT EXISTS documents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id text GENERATED ALWAYS AS (
    'DOC-' || lpad(id::text, GREATEST(6, length(id::text)), '0')
  ) STORED UNIQUE,
  submission_id bigint NOT NULL REFERENCES submissions (id),
  storage_object_id bigint UNIQUE REFERENCES storage_objects (id),
  category_code text REFERENCES document_categories (code),
  client_file_key text NOT NULL,
  description text,
  deleted_at timestamptz,
  row_version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, client_file_key)
);
