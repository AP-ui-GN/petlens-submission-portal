CREATE UNIQUE INDEX IF NOT EXISTS consent_versions_body_sha256_uidx
  ON consent_versions (body_sha256);
