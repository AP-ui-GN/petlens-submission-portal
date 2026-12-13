CREATE TABLE IF NOT EXISTS api_tokens (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES admin_users (id),
  name text NOT NULL,
  token_hash bytea NOT NULL UNIQUE,
  prefix text NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}',
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dataset_exports (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  requested_by bigint NOT NULL REFERENCES admin_users (id),
  token_id bigint REFERENCES api_tokens (id),
  kind text NOT NULL CHECK (kind IN ('csv', 'json', 'manifest', 'batch_zip')),
  filter jsonb,
  include_pii boolean NOT NULL DEFAULT false,
  row_count int,
  status text NOT NULL DEFAULT 'requested',
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE TABLE IF NOT EXISTS access_grants (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES admin_users (id),
  scope_type text NOT NULL CHECK (scope_type IN ('all_approved', 'submission', 'dog')),
  scope_id text,
  expires_at timestamptz,
  created_by bigint REFERENCES admin_users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
