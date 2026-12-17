# PR #2 independent audit

Audit of pull request [#2](https://github.com/AP-ui-GN/petlens-submission-portal/pull/2), branch `cursor/phase-1-foundation-e680`, commit `373095ba22259e38adcbb322530b07e94e56e53b`.

This pass re-ran the automated suite and a separate synthetic-data script against PostgreSQL. It did not merge the pull request, deploy the app, or call the live Google Drive or Sheets APIs. No Google OAuth variables were present in the environment.

**Verdict at audit time: NOT READY TO MERGE**

## Remediation

Fixes for the confirmed findings are on `cursor/pr2-audit-fixes-e680`. The sections below are the original audit and stay as the record of what was wrong. This table is what changed afterward.

| Finding | What was wrong | What changed | Tests | Still untested |
|---|---|---|---|---|
| Partial video bytes | Only the offset and Drive URL were stored | Chunks are inserted into `upload_chunks` in the same transaction that advances the offset | `tests/fixes/audit-fixes.test.ts` restart via a second process, 1 MiB-plus streaming hash | A multi-gigabyte transfer. Live Drive |
| Dead Drive session | The stored URL was reused forever | `pushStagedBytes` clears the URL and sends the staged rows to a new provider session | Fake provider that rejects the first session | Live Google resumable expiry |
| Expired session budget | Reuse did not reserve the bytes again | Expired or aborted sessions reserve their size again | Expired session returns to `uploading` with `reserved_bytes` 25 | None for this case |
| Duplicate ZIP names | One file id was reported for two entries | Each entry occurrence gets its own key. Different bytes are not replaced | Two `walk.mp4` entries, different checksums and file ids | Live Drive |
| ZIP overall success | A failed entry could still look successful | Response `ok` is false when any entry failed | `../evil.mp4` plus `ok.mp4` | Browser display of that response |
| Nested ZIP folders | Not proven | `dogs/walk.mp4` and `other/walk.mp4` both stored | Same test file | Live Drive |
| SHA-256 null | No hash was stored | Hash is computed from staged rows, one chunk at a time, and written on completion | Known payload and identical nested files | Download of a live Drive object |
| Consent checkbox | Version id alone created a submission | The API requires `consentAccepted: true` and the current version's SHA-256 | Direct `POST /api/submissions` without the hash returns 400 | A browser click-through of the new field |
| Signed URL after revoke | `/files` did not recheck the token | `authorizeFileRequest` loads the token and grant on every request | Revoked grant returns 404. Revoked token returns 401 | A live byte download |
| Tokens for dataset users | `createApiToken` required the token user to be an owner | An owner can mint a token for another role, narrowed by that role | Dataset-user token in the grant test | The admin UI for minting |
| `access_grants` unused | The table was never read | Dataset users need an active grant. `revoked_at` blocks the next request | Grant then revoke | A grant limited to one dog against a second dog, beyond the helper test |
| App used superuser | Runtime connected as `postgres` | Runtime URL is `petlens_app`. Migrations use `DATABASE_MIGRATE_URL` | `current_user` is `petlens_app`. `CREATE`, `DROP`, and `DELETE` on consent rows fail | A production password rotation |
| ZIP only on `/tmp` | The request temp directory was the only copy | The ZIP is staged in `upload_chunks` first. `/tmp/petlens-cache-*` is rebuilt from those rows and deleted afterward | Materialize after staging, and the ZIP tests above | Killing the process in the middle of a multi-gigabyte ZIP |
| Docker | Image was not run | Comments now state the external database requirement. The image was not built here | None | `docker build` and container health |

Live Google Drive and Sheets are still not tested. Multi-gigabyte transfers and a hundreds-of-files browser session were not run. The placeholder consent text is still in place.

## Classification

| Label | Meaning |
|---|---|
| PASS | Exercised with synthetic data or the automated suite, and the observed behavior matches the requirement |
| CODE VERIFIED | Read in the current source. Not executed against a live external system |
| PARTIAL | Some of the requirement works. A specific gap is named below |
| FAIL | Exercised or read, and the behavior loses data, skips a required control, or contradicts the design |
| NOT TESTED | Not executed in this audit |

## What was run

- `npm test` on 13 Dec 2026: 40 tests, 40 passed, 0 failed. Database `petlens_test` on local PostgreSQL 16.
- A one-off script against `petlens_test` created submissions, upload sessions, a duplicate-name ZIP, admin users, and API tokens. The script was not committed.
- `clients/python/petlens_dl.py` was run against `next start` on port 3011 with `DATABASE_URL` pointed at `petlens_test`.
- Headless Chrome was used in the implementation pass for the empty-form, consent text, no-video submit, and Back behavior. This audit did not repeat a full browser session.
- `docker` and `podman` are not installed. The image was not built.
- GitHub reported no check runs on this branch.

`npm run typecheck`, `npm run lint`, and `npm run build` were not re-executed in this pass. The tree under audit is the commit above, which had passed those commands before this review.

## 1. Upload reliability

**PARTIAL**

### Where a partial upload actually lives

Chunked video bytes are not stored on the application disk.

`PUT /api/uploads/[id]` reads one chunk with `request.arrayBuffer()`. The route rejects a chunk larger than `8 * 256 * 1024` bytes (2 MiB), then forwards those bytes to the Google resumable session. Nothing in that path writes the chunk to a file.

PostgreSQL stores the bookkeeping:

| Location | What was observed |
|---|---|
| `upload_sessions.uploaded_bytes` | `40` after a synthetic chunk record |
| `upload_sessions.provider_state_enc` | 87 bytes. That is the encrypted session URL, not the video |
| `upload_sessions.status` | `failed` after `markUploadFailed`, with the offset kept |
| Local disk | No video payload. `withTempDir` only wraps the multipart ZIP path and deletes its directory in a `finally` block under `os.tmpdir()` (`/tmp` on this machine) |

A second Node process, started after the first had saved the session, read the same upload id and returned `uploaded_bytes` 40 and the same session URL. Process restart does not drop the PostgreSQL row.

### What that does not cover

| Case | Result |
|---|---|
| Application process restart of the offset and encrypted Drive URL | PASS. Shown by the second process |
| Video bytes surviving that restart on local disk | FAIL. The bytes were never written locally. Survival depends on the Google resumable session still accepting the stored URL |
| Replacing a dead Drive session URL | FAIL. `src/app/api/uploads/[id]/route.ts` reuses `driveSessionUrl` whenever it is set. It does not call `getUploadStatus`, and it does not start a new session if the stored URL is rejected |
| ZIP upload across a crash or `/tmp` cleanup | FAIL. The ZIP is streamed to a temp directory and removed when the request ends. There is no chunked ZIP upload. A killed request has no byte offset to resume |
| Container replacement | NOT TESTED. The Dockerfile has no upload volume and no database. A replacement keeps the upload only if `DATABASE_URL` points at a database outside the container |
| Live interrupted Drive transfer | NOT TESTED. No Google credentials were available |

### Expired sessions and the byte budget

FAIL. A session created with a timestamp 48 hours in the past was purged to `expired`, and its 25 bytes were removed from `submissions.reserved_bytes` (the submission stayed at 200 reserved bytes, which matched the two live 100-byte reservations). Reserving the same `client_file_key` again returned that same expired row and did not add the 25 bytes back. `reserveUpload` returns any existing row for that key without looking at `expired`. The chunk route does not reject an expired session. The byte limit can therefore be passed while that session still represents a file.

## 2. Duplicate protection

| Case | Result | Evidence |
|---|---|---|
| Two videos, same filename `walk.mp4`, different `client_file_key` | PASS | Stored names `VID-000001__walk.mp4` and `VID-000002__walk.mp4`, different session ids |
| Same filename and same declared size (both 100 bytes) | PASS | Same run as above. The key is not `name:size` |
| Same content | PARTIAL | Both rows are kept, which matches the design rule not to drop a duplicate. `storage_objects.sha256` was null on all 305 objects created in the script. Nothing flags identical content for the researcher or an administrator |
| Interrupted retry of the same key | PASS for the database session | Retry returned the same session id, `uploadedBytes` 40, and the saved URL. Not tested against a live Drive session |
| Browser refresh | PARTIAL | The queue lives in React state. The form does not call `GET /api/uploads` on load. `sessionStorage` key `petlens-file-keys` maps `name:size:lastModified:entryName` to one UUID, and only the first key for a fingerprint is stored (`src/components/submission-form.tsx`). A later selection with the same fingerprint reuses that key. `matchStoredUpload` returns the first session when two sessions share a name and size, and the form never calls it. A refresh of the real browser was not repeated in this audit |
| Two ZIP entries with the same name `walk.mp4` and different bytes | FAIL | The archive extractor returned both entries. The upload sent one ZIP object and one video object (`VID-000306__walk.mp4`). Both per-file results came back `ok: true` with the same Drive id `file-2`. The second entry's bytes were not uploaded. `parseEntryKeys` keeps one key per entry name, and `storeNamedFile` returns the existing Drive id when that key is already complete |
| Same filename in two ZIP directories (`dogs/walk.mp4` and `other/walk.mp4`) | NOT TESTED as a product result | The Drive test double rejected one of the two paths before a clean conclusion. The form assigns a different `client_file_key` when the entry path differs |

## 3. Large submissions

| Case | Result | Evidence |
|---|---|---|
| 300 video rows in one submission | PASS | 300 `videos` rows in 551 ms. Node heap after that loop was about 32 MB. These rows were metadata only. The files were 10 declared bytes each and were not transferred |
| Chunk memory bound | CODE VERIFIED | The upload route caps a chunk at 2 MiB and then releases it after the Drive call |
| Multi-gigabyte video transfer | NOT TESTED | No multi-gigabyte body was sent |
| Hundreds of files in the browser | NOT TESTED | The file queue is virtualized. The dog-assignment list renders one control per video and is not virtualized |
| ZIP expanded onto disk | CODE VERIFIED | A multipart ZIP is extracted under `/tmp/petlens-*` up to `UPLOAD_MAX_ARCHIVE_EXPANDED_BYTES` (default 8 GiB) before the directory is deleted. That can fill the container disk. It was not executed at that size |

## 4. PostgreSQL

| Case | Result | Evidence |
|---|---|---|
| Migrations `0001` through `0010` | PASS | The audit script ran on `petlens_test` after `npm test`'s migrate path. Tables used below exist |
| Roles | PARTIAL | `petlens_migrator`, `petlens_app`, and `petlens_readonly` exist and `rolcanlogin` is false. The running connection was `current_user = postgres`. The application does not connect as `petlens_app`, so the intended privilege split is not in effect |
| Persistent submission and consent rows | PASS | `PL-2026-0001` and its consent row were readable after the creating call returned |
| Twelve concurrent creates | PASS | 12 distinct ids, `PL-2026-0002` through `PL-2026-0013` |
| Six concurrent reservations of 40 bytes against a 100-byte limit | PASS | 2 fulfilled, 4 rejected, `reserved_bytes` = 80 |
| Upload offset after a new process | PASS | See section 1 |
| Expired reservation accounting | FAIL | See section 1 |
| Worker claim of one job by two concurrent claims | PASS | One claim received job id 1. The other received none |

## 5. Consent

| Case | Result | Evidence |
|---|---|---|
| A consent row is written in the create transaction | PASS | One row, `body_sha256` equal to the version row |
| Server timestamp | PASS | `accepted_at` was `2026-12-13T04:04:29.178Z` (11:04 PM America/New_York on 12 Dec 2026), inside the create call. The insert does not accept a client-supplied time |
| Version | PASS | The row points at `placeholder-not-for-production` |
| Changing the consent record | PASS | `UPDATE consent_records` raised `row is immutable` |
| Changing the consent text | PASS | `UPDATE consent_versions SET body_text` raised `consent text is immutable` |
| Create without a real version id | PASS | Version `999999` raised `Consent is required. Nothing was saved.` |
| Placeholder text in production | PASS | With `PETLENS_ENV=production`, create raised `Consent text has not been approved for production. Nothing was saved.` |
| Skipping the checkbox | PARTIAL | The checkbox is enforced in the browser before `sendPending`. The API treats `consentVersionId` as acceptance. `GET /api/consent` returns that id and the placeholder body. A script that sends the id gets a recorded submission without using the checkbox |

The stored text is still the placeholder. It is not approved consent copy.

## 6. Google Drive and Sheets

**NOT TESTED** against the live account.

No `GOOGLE_OAUTH_*` or `GOOGLE_SHEET_ID` values were set. This audit made no request to `googleapis.com` except where a test double stood in for Drive.

| Behavior | Result |
|---|---|
| Missing incoming-videos folder creates nothing | PASS in `tests/drive-upload.test.ts` (mocked) |
| Submission folder parent is the incoming-videos folder | PASS in that same mocked test |
| A second upload of the same original name starts another Drive upload instead of returning the existing file id | PASS in that same mocked test |
| Sheet append of a submission row, and refusal to add a protected tab in that mocked append | PASS in `tests/submit.test.ts` |
| `assertManagedTab("OWNER DATA")` | PASS in this audit. It throws `The sheet tab OWNER DATA is not written by this portal.` |
| `assertManagedTab("VIDEO INVENTORY")` | PASS as a guard result. The name is allowed. No sheet was written |
| Live folder creation, live resumable upload, live checksum, live sheet row | NOT TESTED |
| `getUploadStatus` (`PUT` with `bytes */total`) | CODE VERIFIED. Implemented on the Drive adapter and not called by the upload route |
| Whole-file Drive PUT | CODE VERIFIED. `uploadFromDisk` sends one PUT. An interrupted transfer is not resumed |

`src/server/google/sheets-mirror.ts` would add `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, `DOG ENTRIES`, and `ARCHIVE INVENTORY`, then `PUT` values starting at `A1`. A shorter inventory does not clear leftover rows below the new range. That path was not executed.

## 7. Admin and API security

| Case | Result | Evidence |
|---|---|---|
| Disabled admin | PASS | `loginAdmin` for a disabled row raised `This account is not allowed.` |
| Review without the CSRF header | PASS | `POST /api/admin/reviews` returned 403 |
| Admin login without `PETLENS_ADMIN_DEV_LOGIN` and without a Google id token | PASS | `POST /api/admin/session` returned 401 |
| Development login | CODE VERIFIED | `PETLENS_ADMIN_DEV_LOGIN=1` accepts an allowlisted email with no Google token. The same flag throws when `PETLENS_ENV=production` |
| Google sign-in | PARTIAL | The server can call Google's `tokeninfo` endpoint. It does not check the token audience. `/admin` has no sign-in form. This was not exercised with a real Google account |
| Unapproved video for a `dataset_user` token | PASS | Download route returned 404 |
| Approved video with `allows_dataset_access` | PASS | Download route returned 200 and a `/files/...` URL |
| Revoked token on `/api/v1` | PASS | `principalFromAuthorization` returned null after `revoked_at` was set |
| Already issued file URL after revoke | FAIL | `GET /files/{token}` returned 503 `Google Drive is not connected. The file was not downloaded.` It did not return 403. The route checks the HMAC and expiry, then looks up the file. It does not check that the API token is still active, that the user is still active, or that the video is still approved |
| Creating a token for a dataset user | FAIL | `createApiToken` raised `Only an owner can create tokens.` The check is on the token's user, so the function cannot mint a token for `dataset_user`, `reviewer`, or `admin`. The dataset-user download check above used a row inserted directly into `api_tokens` |
| `access_grants` | FAIL | The table exists in `migrations/0008_access.sql`. No application code reads it |
| Researcher fields in the default CSV | PASS | Covered by `tests/api/access.test.ts`, which passed again in `npm test` |
| Origin on a state-changing request | PASS | `POST /api/submissions` with no `Origin` returned 403 |
| Upload token | CODE VERIFIED | Upload routes call `authorizeSubmission` and reject a missing or wrong token. A dedicated HTTP case was not added beyond the route source and the ZIP upload, which sent the token |
| Session lookup | CODE VERIFIED | `adminFromSession` loads every admin session and compares hashes in the process |

The file-route 503 is the important authorization result: with Google configured, that same function would open the Drive file for a URL whose token had already been revoked.

## 8. Python client

**PARTIAL**

`python3 clients/python/petlens_dl.py` was run with `PETLENS_API_BASE=http://127.0.0.1:3011` and `PETLENS_API_TOKEN` only. The process exited 0 and wrote `/tmp/pr2-dl/manifest.json`.

The manifest contained `VID-000001`, `sha256: null`, and a relative `/files/...` URL. The client never requested that URL. Requesting it returned 503, the same Drive-not-connected response as section 7. The source file tells the operator to set the PetLens base URL and token. It does not read Google client secrets.

What the design describes, and this client does not do: download the bytes, follow a relative URL, or compare a SHA-256. SHA-256 is null because the upload path never calculates it.

## 9. Docker

**NOT TESTED**

`docker` and `podman` are not on this machine. The image was not built or started. PostgreSQL connectivity, the worker, and health checks were not observed inside a container.

From `Dockerfile`:

- Build uses `npm run build` and runs `node server.js` from the standalone output.
- `ffmpeg` is installed in the runtime image.
- `migrations/` is copied. No command runs `npm run db:migrate`.
- The worker is not started. `src/server/worker.ts` processes a single batch and exits.
- There is no `HEALTHCHECK` instruction.
- The runtime stage does not include a Postgres server. The image needs an external `DATABASE_URL`.

`/api/health` returns `{ ok: true }` without touching the database. `/api/health/ready` returns 503 when Google is not configured, including when the database query succeeds. That was observed on the host process, not in a container.

## 10. Comparison with the Phase 0 documents

The five documents are `docs/UPDATED_SYSTEM_ARCHITECTURE.md`, `docs/UPDATED_DATABASE_SCHEMA.md`, `docs/IMPLEMENTATION_ROADMAP.md`, `docs/STORAGE_PROVIDER_DESIGN.md`, and `docs/API_AND_DATASET_ACCESS_DESIGN.md`.

| Design item | Result |
|---|---|
| PostgreSQL, forward SQL migrations, `PL` / `DOG` / `VID` / `DOC` ids | PASS for ids and the migration files. Role login split is PARTIAL |
| Upload token stored as a hash and returned once | PASS |
| Consent version and immutable consent record | PASS. Placeholder text. Checkbox bypass is PARTIAL |
| `client_file_key` instead of `submissionId:name:size` | PASS for direct uploads. FAIL for two ZIP entries with the same name |
| `reserved_bytes` / `stored_bytes` | PASS under concurrency. FAIL after session expiry |
| Encrypted Drive session URL, not sent to the browser | PASS. `publicUpload` does not include it |
| Resumable chunk upload that asks Drive for the true offset after a crash | FAIL. Offset in Postgres is kept. `getUploadStatus` is not used |
| Storage provider used for all file IO, with contract tests | PARTIAL. Memory and local adapters have a contract test. The HTTP upload route calls `GoogleDriveStorage` directly. Live Drive is NOT TESTED |
| `PL-…/Videos`, `Dataset`, `Documents` under the existing incoming folder | CODE VERIFIED in `ensureSubmissionTree`. The live parent folder was NOT TESTED |
| Provisional dogs, claimed id as a candidate, admin link and undo | PASS in `tests/identity/dogs.test.ts` |
| Per-video metadata with unknown / not provided | PARTIAL. Columns and `updateVideoMetadata` exist. The form does not collect surface, gait, date, or unknown |
| CSV metadata import | CODE VERIFIED parser only. The form does not call it |
| Keep the original ZIP and extract in a worker | PARTIAL. The multipart path can store the ZIP when extraction continues. A rejected archive returns before the ZIP is stored. Extraction during the request is not the worker. Chunked ZIP upload is absent |
| Sheet inventory mirror, without writing `OWNER DATA`, `DOG DATA`, `CONSENT`, `RESPONSES` | PARTIAL. The guard exists. The mirror was not run. Live Sheets was NOT TESTED |
| ffprobe, original unchanged, SHA-256 of the analyzed bytes | FAIL. `probeVideo` ran `ffprobe -version` and stored that version with `source_sha256` null and raw note `A full probe runs when the stored file is on disk.` The video bytes were not opened |
| Admin allowlist, roles, review, dog link | PARTIAL. APIs exist for review and link. `/admin` is a list for an existing cookie and has no sign-in control, filters, or download |
| `/api/v1` videos, CSV, download, manifest, tokens | PARTIAL. Those routes exist. Dogs, submissions, and dataset JSON routes from the API document are absent. Token minting rejects non-owner users. Signed URLs ignore revocation |
| `access_grants` | FAIL. Unused |
| Python client downloads and verifies | PARTIAL. It writes a manifest. It does not download or verify |
| Turnstile, shared rate limits, 500-file browser test, multi-GB transfer, backup restore | NOT TESTED. Rate limiting is an in-memory map in the Node process |
| Staging and production go-live | NOT TESTED |

## Reproduction

From a machine with PostgreSQL and `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/petlens_test`:

1. `npm test` for the 40 committed tests.
2. Duplicate ZIP names: build a stored-method ZIP with two local entries named `walk.mp4` and different payloads. Submit it through `uploadOneFile` with a Drive test double and two different `clientFileKey` values for that same entry name. Observe one video upload and two success results that share a file id.
3. Expiry: reserve a session with `now` 48 hours ago, call `purgeExpiredSessions`, reserve the same `client_file_key`, and compare `reserved_bytes`.
4. Restart: `saveDriveSession`, then read that upload id from a second Node process.
5. Consent: create with the placeholder version, then `UPDATE consent_records` and `UPDATE consent_versions`. Set `PETLENS_ENV=production` and create again.
6. Download revoke: issue a file token, set `api_tokens.revoked_at`, then `GET /files/{token}`.
7. Python: `PETLENS_API_BASE` and `PETLENS_API_TOKEN` only, then open the manifest and request the `url` field.

## Remaining work

Do not treat this list as an implementation pass. It is the gap list from this audit.

1. Store or resume partial video bytes in a way that survives a lost Drive session URL, and reject or re-reserve expired sessions.
2. Stop reporting a second ZIP entry as uploaded when it shares an entry name with one that was already stored.
3. Compute SHA-256 from the stored bytes, and run ffprobe on those bytes without rewriting them.
4. Re-check token revocation, user status, and review status inside `GET /files/[token]`.
5. Let an owner mint a token for a dataset user, and enforce `access_grants`.
6. Make the Python client download the file and compare the hash.
7. Build the Docker image, run migrations, run the worker, and hit `/api/health` and `/api/health/ready` against a separate Postgres.
8. Exercise Drive and Sheets with a test Google account. This audit did not.
9. Replace the placeholder consent text before any real researcher submission.

## Verdict

NOT READY TO MERGE
