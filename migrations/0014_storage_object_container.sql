CREATE INDEX IF NOT EXISTS storage_objects_container_idx
  ON storage_objects (container_id)
  WHERE container_id IS NOT NULL;

CREATE OR REPLACE FUNCTION reject_cross_submission_container() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.container_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM upload_sessions sessions
    JOIN storage_containers containers ON containers.id = NEW.container_id
    WHERE sessions.storage_object_id = NEW.id
      AND sessions.submission_id = containers.submission_id
  ) THEN
    RAISE EXCEPTION 'storage object container belongs to a different submission';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS storage_objects_container_submission ON storage_objects;
CREATE TRIGGER storage_objects_container_submission
  BEFORE UPDATE OF container_id ON storage_objects
  FOR EACH ROW EXECUTE FUNCTION reject_cross_submission_container();
