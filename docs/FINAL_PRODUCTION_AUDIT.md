# Final production audit

The 16 Dec 2026 pass is in `docs/FINAL_PRODUCTION_READINESS_REPORT.md`. This file is the 15 Dec audit. PR #5 is still unmerged. `PL-2026-0001` was not changed.

Date: 15 Dec 2026, America/New_York. Branch `cursor/production-readiness-e680`. PR #5 is open and unmerged. This pass inspected the code, fixed the defects listed below, and ran the full automated suite twice. It did not deploy, did not write to Drive or Sheets, and did not change `PL-2026-0001`.

Earlier reviews remain in `docs/PR2_INDEPENDENT_AUDIT.md`, `docs/FINAL_INTEGRATION_REVIEW.md`, and `docs/SECURITY_REVIEW.md`. The test table is `docs/FINAL_TEST_RESULTS.md`. The blocker list is `docs/REMAINING_PRODUCTION_BLOCKERS.md`.

## 1. Verdict

**NOT READY FOR PRODUCTION.**

The intake path can reserve a thousand distinct files, reject a bad ZIP, resume a dropped disk chunk, and keep a completed video from being uploaded twice. That was shown with mocks and a disposable database. It was not shown in a browser, against live Drive, or at the size a university would send. Consent text, permission codes, credential rotation, hosting, and both Docker images are still open.

## 2. What was inspected

Frontend form, upload sessions, chunk staging, ZIP extraction, Drive adapter, Sheets mirror, worker, admin sign-in, Postgres migrations `0001` through `0014`, and the automated tests. The live database `petlens_google_test` was only counted: eight `storage_objects` rows for `PL-2026-0001` still have a null `container_id`.

## 3. Defects fixed in this pass

| Defect | Fix | Test |
| --- | --- | --- |
| Sheet sync took `pg_advisory_lock` and `pg_advisory_unlock` through `pool.query`, so the lock and the unlock could land on different connections and the lock could stick | `withSessionLock` holds one pooled client for both | `tests/db/lock.test.ts` |
| Reporting-tab filters stopped at row 1,000 | The filter range no longer sets `endRowIndex` | `tests/sheets/filter-range.test.ts` |
| Two files with the same name, size, and timestamp shared one resume key, and the second key was not saved | Each file gets its own key, and both keys are stored | `tests/uploads/file-keys.test.ts` |
| `uploadFromDisk` sent the whole file in one PUT | It now sends 256 KiB chunks and, after a failed chunk, asks Drive for the confirmed offset | `tests/drive-upload.test.ts` |
| A stored video uploaded again opened another Drive session, and a repeat with different bytes could be confused with an empty staged file | A completed non-ZIP returns the existing file id. Different bytes are rejected. ZIP retries still go through extraction | `tests/uploads/stored-retry.test.ts` |
| A failed ffprobe was stored and then swallowed, so the job was marked succeeded | The probe error is recorded and then raised so the job can retry | `tests/jobs/recover.test.ts` |

Multipart ZIP and video storage now goes through the staged chunk uploader instead of a one-shot Drive PUT. The ZIP identity test still passes: two entries named `walk.mp4` keep different checksums and different Drive ids.

## 4. Historical backfill

Not run. The earlier dry run, which this pass did not repeat as a write, mapped the eight `PL-2026-0001` files as follows. A count during this pass still shows eight null container ids.

| Object id | File | Session kind | Container id | Container kind |
| --- | --- | --- | --- | --- |
| 1 | dog-a-side.mp4 | video | 2 | videos |
| 2 | dog-a-front.mp4 | video | 2 | videos |
| 3 | walk.mp4 | video | 2 | videos |
| 4 | walk.mp4 | video | 2 | videos |
| 5 | protocol.txt | document | 4 | documents |
| 6 | trials.zip | archive | 3 | dataset |
| 7 | gait.mp4 | video | 2 | videos |
| 8 | readme.txt | document | 4 | documents |

`scripts/backfill-container-ids.ts` updates nothing unless `BACKFILL_APPLY=1` and `BACKFILL_SUBMISSION=PL-2026-0001`. It also refuses to apply until migration `0014` is present. `petlens_google_test` stops at `0011`. Do not apply either change until you approve it.

Rollback after an approved apply, only while those pairs are unchanged:

```sql
BEGIN;
UPDATE storage_objects
SET container_id = NULL
WHERE (id, container_id) IN ((1, 2), (2, 2), (3, 2), (4, 2), (5, 4), (6, 3), (7, 2), (8, 4));
-- expect 8 rows
COMMIT;
```

## 5. Upload, Drive, and Sheets

New browser uploads use 256 KiB-aligned chunks. The server stores each chunk in `upload_chunks` before acknowledging it. Disk uploads used by the multipart path now use the same staged uploader, so a completed file keeps its Drive session instead of starting another one.

`queryDrive` follows page tokens up to 20 pages and then fails instead of silently stopping at 1,000 names. Folder creation still looks up `Petlens Dataset` and `01 - Incoming Videos` and stops if either is missing. It does not create a replacement root. It also does not move files into `02 - Approved Videos`, `03 - Rejected Videos`, or `04 - Dataset Information`.

The mirror writes `SUBMISSIONS`, `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, `DOG INVENTORY`, `DOG ENTRIES`, and `ARCHIVE INVENTORY`. It updates an existing submission row. It refuses a tab whose header does not match. Protected tabs are not in that list. PostgreSQL stays authoritative. A failed sync leaves the submission finalized and the job can be retried. These statements are from mocked tests, not a new live spreadsheet write.

`DOG INVENTORY` still has no submission id. That header was not changed.

## 6. Database and worker

Migrations run in order on the disposable test database at the start of `npm test`. Submission, video, document, and storage-object ids are generated per row. The 1,000-row reservation created 1,000 videos, 1,000 storage objects, and 1,000 stored names, including repeated original filenames. Two parallel reservations stayed on their own submissions.

Migration `0014` rejects a container from another submission. The worker requeues a lock older than 15 minutes. A failed probe is no longer marked succeeded. Jobs use `FOR UPDATE SKIP LOCKED`.

## 7. Security

Admin ID tokens are checked locally with `jose`: RS256, Google issuer, expiry, verified email, and audience. Sessions are looked up by hash. Sign-out expires the row. Cookies are `HttpOnly`, and `Secure` in production. Sign-in is rate limited. Logs redact database URLs and credential-shaped values. ZIP path checks and the origin check are covered by tests.

`npm audit` reports one low esbuild advisory about the development server on Windows. No high or critical advisory was reported.

A live admin login was not run. The OAuth secret in chat has not been rotated.

## 8. Verification

Both passes, after the last code change, at about 11:34 PM and 11:37 PM America/New_York:

- `npx tsc --noEmit`: passed
- `npm run lint`: passed
- `npm test`: 78 passed, 0 failed
- `python3 clients/python/test_petlens_dl.py`: 7 passed
- `npm run build`: passed

Docker was not built. `docker` is not installed. No browser runner exists in the repository, so the form was not clicked through at 100, 500, or 1,000 files.

## 9. Verdict

**NOT READY FOR PRODUCTION.**
