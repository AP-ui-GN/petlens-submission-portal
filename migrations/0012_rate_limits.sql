CREATE TABLE IF NOT EXISTS rate_limit_hits (
  bucket text NOT NULL,
  hit_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rate_limit_hits_bucket_idx ON rate_limit_hits (bucket, hit_at);

GRANT SELECT, INSERT, DELETE ON rate_limit_hits TO petlens_app;
