ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS source_archive_id bigint REFERENCES archives (id);

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS archive_entry_path text;

CREATE INDEX IF NOT EXISTS documents_source_archive_idx
  ON documents (source_archive_id)
  WHERE source_archive_id IS NOT NULL;
