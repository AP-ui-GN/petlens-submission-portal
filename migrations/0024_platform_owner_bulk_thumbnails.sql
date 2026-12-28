-- Platform-owner bootstrap flags, stored video thumbnails, and bulk ZIP downloads.
-- Additive. Existing submissions and historical storage references stay in place.

ALTER TABLE admin_users
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;

ALTER TABLE videos
  ADD COLUMN IF NOT EXISTS thumbnail_object_key text;

CREATE TABLE IF NOT EXISTS bulk_downloads (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id text NOT NULL UNIQUE,
  actor_kind text NOT NULL CHECK (actor_kind IN ('admin', 'portal', 'dataset')),
  actor_id bigint NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'running', 'ready', 'failed', 'expired')),
  file_refs jsonb NOT NULL,
  object_key text,
  size_bytes bigint,
  sha256 bytea,
  last_error text,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS bulk_downloads_actor_idx ON bulk_downloads (actor_kind, actor_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON bulk_downloads TO petlens_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO petlens_app;
