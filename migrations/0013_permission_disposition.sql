ALTER TABLE usage_permission_types
  ADD COLUMN IF NOT EXISTS disposition text NOT NULL DEFAULT 'unspecified';

UPDATE usage_permission_types
SET disposition = 'granted'
WHERE allows_dataset_access = true AND disposition = 'unspecified';

ALTER TABLE usage_permission_types
  DROP CONSTRAINT IF EXISTS usage_permission_types_disposition_check;

ALTER TABLE usage_permission_types
  ADD CONSTRAINT usage_permission_types_disposition_check
  CHECK (
    (disposition = 'granted' AND allows_dataset_access)
    OR (disposition = 'denied' AND NOT allows_dataset_access)
    OR (disposition = 'limited' AND NOT allows_dataset_access)
    OR disposition = 'unspecified'
  );
