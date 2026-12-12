# Security

Google credentials are read on the server from `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`, and `GOOGLE_SHEET_ID`. They are not `NEXT_PUBLIC_` variables. The OAuth account is petlens.app@gmail.com. A password is not stored or sent.

Upload limits are read on the server from `UPLOAD_MAX_FILE_BYTES`, `UPLOAD_MAX_SUBMISSION_BYTES`, `UPLOAD_MAX_ARCHIVE_ENTRIES`, `UPLOAD_MAX_ARCHIVE_EXPANDED_BYTES`, `UPLOAD_MAX_COMPRESSION_RATIO`, `UPLOAD_MAX_ARCHIVE_DEPTH`, and `UPLOAD_BATCH_SIZE`. Defaults are 1 GiB per file, 8 GiB per submission, 2000 archive entries, 8 GiB expanded, a compression ratio of 100, an archive depth of 3, and 1 file per request.

The server streams each upload to a temporary directory and does not read the whole request with `arrayBuffer()`. Video chunks are limited to 2 MiB and are forwarded to Drive with a `Content-Range`. The Drive session URL stays on the server. A ZIP is still uploaded in one request and is not resumed if that request stops. The browser reads only a ZIP's central directory to preview the file list.

Already stored files count toward `UPLOAD_MAX_SUBMISSION_BYTES`. A ZIP is measured by the bytes it expands to, including nested archives, and an entry that would pass that total is not stored. Central-directory reading stops once `UPLOAD_MAX_ARCHIVE_ENTRIES` is reached. Nested archives use the same entry and byte totals. An archive rejected for those limits leaves no extracted files behind.

A file named `.zip` is accepted only when its bytes are a ZIP archive. Extraction rejects absolute paths, `..`, control characters, encrypted entries, symbolic links, unsupported compression, entries that expand beyond the compression ratio, and archives that exceed the entry or size limits. Extracted bytes are written under the temporary submission directory using generated names, never using the entry path as a filesystem path. Rejected entries are returned with a reason and are not uploaded.

Submit does not confirm a submission unless Drive has stored at least one file and Sheets has written the row. A missing credential returns a not-connected error and no submission ID. Retry looks up an existing Drive file by its original name in the submission folder and does not upload that file again.
