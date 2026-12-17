# Final test results

## 16 Dec 2026, later, America/New_York

| Test | Command or method | Result | Kind |
| --- | --- | --- | --- |
| JavaScript tests | `npm test` | 84 passed, 0 failed | Automated |
| Lint | `npm run lint` | Passed | Automated |
| Browser form | `npm run test:browser` | Passed in 1.2 seconds. Two `walk.mp4` files, a PDF, and a ZIP. Refresh kept the submission id | Browser, local database, not Drive |
| Browser 100 files | `BROWSER_FILE_COUNT=100 npm run test:browser:batch` | Passed in 2.0 seconds. 100 `local-` ids | Browser, tiny files, not Drive |
| Browser 500 files | `BROWSER_FILE_COUNT=500 npm run test:browser:batch` | First attempt stored 120 and failed 380 because the start limit was 120 a minute. After the limit was raised, passed in 7.8 seconds | Browser, tiny files, not Drive |
| Browser 1,000 files | `BROWSER_FILE_COUNT=1000 npm run test:browser:batch` | Passed in 13.9 seconds. 1,000 `local-` ids | Browser, tiny files, not Drive |
| Workbook header read | `npx tsx scripts/read-sheet-headers.ts` | Read-only. Headers recorded for `OWNER DATA`, `DOG DATA`, `CONSENT`, and `RESPONSES`. `BATCH SUBMISSIONS` was absent | Live read, no write |
| Docker images | GitHub Actions run 49957268709 | Web and worker images built for `fbc7688` | CI. Not rebuilt for the later commit |
| CI verify | Same run | Lint, typecheck, tests, Python, and production build passed | CI |
| Live `PL-2026-0001` | Null `container_id` count | Still 8 | Read-only |

## 16 Dec 2026, America/New_York

Branch `cursor/production-readiness-e680`. After the archive-retry and approval-move changes:

| Test | Command or method | Result | Kind |
| --- | --- | --- | --- |
| Typecheck | `npx tsc --noEmit` | Passed | Automated |
| Lint | `npm run lint` | Passed | Automated |
| JavaScript tests | `npm test` | 81 passed, 0 failed, about 160 seconds | Automated, disposable `petlens_test` |
| Python client | `python3 clients/python/test_petlens_dl.py` | 7 passed | Automated, local HTTP server |
| Archive retry | `tests/uploads/archive-retry.test.ts` | Passed. A failed entry keeps the ZIP bytes. The retry does not upload the archive again. After success, a later retry reads the stored archive back | Simulated Drive |
| Approval move | `tests/review/organize.test.ts` | Passed. An approved video is moved once into the existing `02 - Approved Videos` folder. A missing folder creates nothing and the file status stays failed | Simulated Drive |
| Live Drive, live Sheets, browser batches, Docker | Not run | Not run | See `docs/INSTITUTIONAL_UPLOAD_TEST_REPORT.md` |
| `PL-2026-0001` container ids | `SELECT COUNT(*) FROM storage_objects WHERE container_id IS NULL` on `petlens_google_test` | 8. No update | Read-only |

The 15 Dec results below are the previous pass. They are not a second run of this commit.

## 15 Dec 2026, America/New_York

Branch `cursor/production-readiness-e680`. Two complete passes were run after the last code change of that pass. Both passed. These results are from the second pass unless a row says otherwise.

`PL-2026-0001` was not modified. No live Drive or Sheets write was made.

| Test | Command or method | Result | Kind |
| --- | --- | --- | --- |
| Typecheck | `npx tsc --noEmit` | Passed, both passes | Automated |
| Lint | `npm run lint` | Passed, both passes | Automated |
| JavaScript tests | `npm test` | 78 passed, 0 failed, about 140 seconds, both passes | Automated, disposable database `petlens_test` |
| Python client | `python3 clients/python/test_petlens_dl.py` | 7 passed, both passes | Automated, local HTTP server, not Google |
| Production build | `npm run build` | Passed, both passes | Automated |
| Migrations | `npm test` calls `migrate()` on empty `petlens_test` before the suite | Applied. A changed migration file would fail the checksum check | Automated |
| Container link | `tests/uploads/container-link.test.ts` | Passed. Videos, documents, archives, late folder row, cross-submission rejection, mirror file ids | Automated |
| Duplicate filenames | `tests/fixes/audit-fixes.test.ts` zip case and `tests/uploads/file-keys.test.ts` | Passed. Two `walk.mp4` entries keep different bytes and different client keys | Automated |
| 10, 100, 500, and 1,000 files | `tests/scale/batch.test.ts` reserves 1,000 video rows, including 500 copies of the name `walk.mp4` | Passed in 1.9 seconds, 9 MB heap growth. Unique storage objects and stored names: 1,000 | Simulated database rows. Not a file transfer |
| Two researchers at once | Same file, 25 reservations each in `Promise.all` | Passed. Counts stayed on separate submissions | Simulated |
| Interrupted disk upload | `tests/drive-upload.test.ts` | Passed. A 256 KiB chunk is acknowledged, the next chunk returns HTTP 500, the upload resumes and the bytes match | Simulated Drive |
| Completed upload retry | `tests/uploads/stored-retry.test.ts` | Passed. The same file does not open a second Drive session. Different bytes are rejected | Simulated Drive |
| Drive folder placement | `tests/drive-upload.test.ts` | Passed. Missing `01 - Incoming Videos` creates nothing | Simulated Drive |
| Drive pagination | `tests/drive/pagination.test.ts` | Passed. 1,001 files, one duplicate id, one empty page, one HTTP 429, and a stop after 20 pages | Simulated Drive |
| Sheets mirror | `tests/sheets/mirror.test.ts` | Passed. Replace in place, no duplicate submission row, HTTP 500 retry, foreign header refused, wrong Google account refused, submission kept when Sheets is down | Simulated Sheets |
| Sheet filter range | `tests/sheets/filter-range.test.ts` | Passed. The filter is not capped at 1,000 rows | Automated |
| Worker recovery | `tests/jobs/recover.test.ts` | Passed. A stuck lock returns to the queue. A failed probe is recorded and the error is raised | Automated |
| Advisory lock | `tests/db/lock.test.ts` | Passed. A failed sync releases the lock on the same connection | Automated |
| Admin sign-in | `tests/auth/google-id-token.test.ts`, `tests/auth/admin-session.test.ts` | Passed. Local RS256 check, expired session ignored, sign-in rate limit | Automated. No live Google account |
| ZIP safety | `tests/archive.test.ts` and the zip identity test | Passed | Automated |
| Security headers and origin | `tests/security/request.test.ts`, `tests/security/redact.test.ts` | Passed | Automated |
| Dependency audit | `npm audit` | 1 low advisory: esbuild development server on Windows. No high or critical advisory | Automated |
| Live Drive upload | Not run | Not run | Live, needs approval |
| Live Sheets write | Not run | Not run | Live, needs approval |
| Browser upload of 100, 500, or 1,000 videos | Not run. The repository has no browser test runner | Not run | Browser |
| Multi-gigabyte video | Not run | Not run | Live |
| Docker web image | `docker build --target web -t petlens-web .` | Not run. `docker` is not installed | Deployment |
| Docker worker image | `docker build --target worker -t petlens-worker .` | Not run. `docker` is not installed | Deployment |
| Historical backfill | `scripts/backfill-container-ids.ts` without `BACKFILL_APPLY` | Not run in this pass. The earlier dry run found 8 matches and updated 0. A count after this pass still shows 8 null `container_id` values on `petlens_google_test` | Read-only count only |

The 1,000-row result does not mean 1,000 videos were uploaded to Drive or through a browser.
