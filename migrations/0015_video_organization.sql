ALTER TABLE videos
  ADD COLUMN IF NOT EXISTS organization_status text NOT NULL DEFAULT 'not_requested';

ALTER TABLE videos DROP CONSTRAINT IF EXISTS videos_organization_status_check;
ALTER TABLE videos
  ADD CONSTRAINT videos_organization_status_check
  CHECK (organization_status IN ('not_requested', 'pending', 'organized', 'failed'));
