# Upload staging

Uploaded bytes are stored in PostgreSQL table `upload_chunks` before the portal tells the browser the chunk is safe. A Google resumable session URL is not the copy of the file.

## Lifecycle

1. The browser sends one bounded chunk, or a multipart body with a declared `size`.
2. The server inserts that slice into `upload_chunks` and advances `upload_sessions.uploaded_bytes` in the same database transaction.
3. The HTTP response uses that committed offset. A chunk that exists only in process memory is not acknowledged.
4. The server then reads the staged rows one at a time and sends them to the storage provider. It does not load the whole file into memory.
5. If the provider session fails or is rejected, the server clears `provider_state_enc`, opens a new provider session, and sends the staged rows again from the first byte.
6. When the provider reports the object complete, the server hashes the staged rows one at a time, writes `storage_objects.sha256`, and deletes the `upload_chunks` rows.
7. Identical checksums do not collapse two files. Each file keeps its own video or document id.

A ZIP is staged with the same table before it is extracted. Extraction rebuilds a cache file from those rows, under `os.tmpdir()/petlens-cache-*`, and deletes that cache when the request finishes. The cache is not the original. If the process stops after the ZIP rows are committed, a later attempt can rebuild the cache from PostgreSQL and continue. Unsafe ZIP entries are stored as failed results. The response `ok` field is false when any entry failed. The original ZIP is sent to the provider as its own archive object.

An expired upload session releases `reserved_bytes`. Using the same `client_file_key` again reserves those bytes once more and returns the same session.

## Cleanup

- Chunk rows remain while the provider object id or the SHA-256 is missing.
- They are deleted only after both are stored.
- The request cache directory is removed at the end of the request even when the database rows remain.
- Failed and expired sessions are not deleted from `upload_chunks` by the request cache cleanup.

## Production storage

`DATABASE_URL` must point at PostgreSQL outside the application container, using the `petlens_app` role. The database volume has to hold the bytes of in-progress uploads. Plan for `UPLOAD_MAX_SUBMISSION_BYTES` times the number of uploads that can be in progress at once, plus normal database overhead.

`DATABASE_MIGRATE_URL` is a separate role used only to apply `migrations/`. The running app does not use it. When `PETLENS_ENV` is not `production`, `npm run db:migrate` sets the local `petlens_app` password to `petlens_app`. Production must set that password outside this repository and must not rely on that local value.

Container disk and `/tmp` are not the durable copy. Replacing the app container keeps an in-progress upload only because the chunks are in PostgreSQL.

Live Google Drive was not used to verify this path. Automated tests use a fake provider and a Drive test double.
