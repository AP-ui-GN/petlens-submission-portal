ALTER TABLE upload_sessions ADD COLUMN IF NOT EXISTS original_filename text NOT NULL DEFAULT '';
ALTER TABLE upload_sessions ADD COLUMN IF NOT EXISTS relative_path text NOT NULL DEFAULT '';
ALTER TABLE upload_sessions ADD COLUMN IF NOT EXISTS mime_type text NOT NULL DEFAULT 'application/octet-stream';
ALTER TABLE upload_sessions ADD COLUMN IF NOT EXISTS provider_object_id text;
ALTER TABLE upload_sessions ADD COLUMN IF NOT EXISTS stored_name text;
ALTER TABLE upload_sessions ALTER COLUMN original_filename DROP DEFAULT;
ALTER TABLE upload_sessions ALTER COLUMN relative_path DROP DEFAULT;
ALTER TABLE upload_sessions ALTER COLUMN mime_type DROP DEFAULT;
