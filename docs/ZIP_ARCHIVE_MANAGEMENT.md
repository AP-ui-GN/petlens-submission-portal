# ZIP archives

The original ZIP is an `archives` row and a file under `Dataset/`. It is not a video.

Until every extracted entry is stored, the ZIP bytes remain in `upload_chunks`. A failed entry can be retried without uploading the archive again. When extraction succeeds, those chunks are deleted and `archives.status` becomes `extracted`. A later retry reads the stored Drive file. If any entry fails, status stays `failed`.

Each extracted file gets its own `VID-` or `DOC-` id, its own SHA-256, and `source_archive_id` plus `archive_entry_path`. Two entries with the same name stay two rows.

Checks already in `src/server/uploads/extract-zip.ts`: path traversal, symlinks, encryption, entry count, expanded size, nesting depth, and compression ratio. A damaged archive is not marked extracted.

The original ZIP is kept in Drive after extraction. There is no automatic deletion policy.
