ALTER TABLE upload_sessions
  ADD COLUMN IF NOT EXISTS provider_confirmed_bytes bigint NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS upload_chunks (
  upload_session_id uuid NOT NULL REFERENCES upload_sessions (id),
  offset_bytes bigint NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 8388608),
  bytes bytea NOT NULL,
  PRIMARY KEY (upload_session_id, offset_bytes),
  CHECK (octet_length(bytes) = size_bytes)
);

ALTER TABLE access_grants
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz;

GRANT USAGE ON SCHEMA public TO petlens_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO petlens_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO petlens_app;
GRANT DELETE ON upload_chunks TO petlens_app;

REVOKE UPDATE, DELETE ON consent_records FROM petlens_app;
REVOKE INSERT, UPDATE, DELETE ON consent_versions FROM petlens_app;
REVOKE UPDATE, DELETE ON audit_events FROM petlens_app;
REVOKE UPDATE, DELETE ON review_decisions FROM petlens_app;
REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM petlens_app;

DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO petlens_app', current_database());
END $$;
