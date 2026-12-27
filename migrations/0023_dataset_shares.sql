-- Authorized researchers can receive explicit dataset shares.
-- Additive. Existing submissions and operational records stay in place.

CREATE TABLE IF NOT EXISTS dataset_shares (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  portal_account_id bigint NOT NULL REFERENCES portal_accounts (id),
  scope_type text NOT NULL CHECK (scope_type IN ('all_approved', 'submission', 'dog')),
  scope_id text,
  expires_at timestamptz,
  created_by bigint REFERENCES admin_users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS dataset_shares_account_idx
  ON dataset_shares (portal_account_id)
  WHERE revoked_at IS NULL;

GRANT SELECT, INSERT, UPDATE ON dataset_shares TO petlens_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO petlens_app;
