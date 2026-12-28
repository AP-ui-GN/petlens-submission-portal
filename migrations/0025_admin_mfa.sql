-- Mandatory platform-owner MFA. Additive. Existing administrator rows stay in place.

ALTER TABLE admin_sessions
  ADD COLUMN IF NOT EXISTS mfa_verified boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS admin_mfa_challenges (
  id_hash bytea PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES admin_users (id),
  expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_mfa_recovery_codes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES admin_users (id),
  code_hash bytea NOT NULL UNIQUE,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_mfa_challenges_user_idx ON admin_mfa_challenges (user_id, expires_at);
CREATE INDEX IF NOT EXISTS admin_mfa_recovery_codes_user_idx ON admin_mfa_recovery_codes (user_id) WHERE used_at IS NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON admin_mfa_challenges, admin_mfa_recovery_codes TO petlens_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO petlens_app;
