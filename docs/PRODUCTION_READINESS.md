# Production readiness

Verdict: **CODE READY — EXTERNAL SETUP OR LIVE VALIDATION REMAINS.** The code is on `main` at `52e7254`. It is not authorized for institutional submissions. See `docs/OWNER_ACTION_CHECKLIST.md`.

Date: 16 Dec 2026, America/New_York. Checked out from `main` after PR #2 merged.

The portal can create a submission in development, store files in a disposable database, and keep a placeholder consent acceptance tied to that submission. It cannot yet be handed to an outside institution. With `PETLENS_ENV=production`, create is refused while the current consent version is the placeholder or while no permission code with a granted, denied, or limited disposition exists. No approved wording file and no official permission file were in the repository. No host is configured. Live Drive and Sheets were not exercised in this pass. The OAuth secret that was pasted into chat still needs rotation by the owner.

## Evidence from the audit on `main`

- `npm run lint` and `npx tsc --noEmit` passed.
- `npm test`: 92 tests, 43 suites, 0 failed, about 3 minutes 3 seconds, database `petlens_test`.
- `npm run build` passed. Docker is not installed in this workspace. The Docker job on `ad71843`, the tree merged into `main`, passed before that merge.
- `python3 clients/python/test_petlens_dl.py`: 7 tests, OK. Local HTTP only.
- `npm run test:browser`: 1 passed in 2.7 seconds. Tiny files, Drive skipped. The receipt said the files were not in Drive and had not been reviewed. The same form at a 390×844 viewport showed the name field and Continue button with no horizontal overflow. That check did not submit a file.
- Browser batches of tiny files, Drive skipped: 100 files in 2.0 seconds, 500 in 6.8 seconds, 1,000 in 13.9 seconds. These are not large-video tests.
- The suite's ffprobe test read a generated 160×120 clip. No multi-gigabyte video was uploaded.
- Live Drive and live Sheets were not used. The container backfill was not applied. `PL-2026-0001` was not modified.

## What a passing unit test does not show

The 100-, 500-, and 1,000-file browser batches on this audit used tiny local files. They were not Drive uploads and they were not research videos.
