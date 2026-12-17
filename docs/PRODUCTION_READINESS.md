# Production readiness

Verdict: **NOT READY**

Date: 16 Dec 2026, America/New_York.

The portal can create a submission, store files in a disposable database, keep identities distinct, and tell the researcher that the data has not been reviewed. It cannot yet be handed to an outside institution. Production create is blocked on placeholder consent. No host is configured. Live Drive and Sheets were not exercised in this pass. The OAuth secret that was pasted into chat still needs rotation by the owner.

## Evidence

- `npx tsc --noEmit` passed.
- `npm test`: 89 tests, 42 suites, 0 failed, about 2 minutes 51 seconds, database `petlens_test`.
- `npm run test:browser`: 1 passed in 2.8 seconds. Tiny synthetic files. `PETLENS_SKIP_DRIVE=1`. The receipt showed "Not stored in Google Drive" and "has not been reviewed".
- `npm run build` passed.
- `npm audit --omit=dev`: 0 high, 0 critical, 0 moderate, 0 low.
- GitHub Actions on the previous commit `0772589` passed verify, browser, and Docker on both the push and the pull request. This later commit has not been through that workflow yet.
- Container backfill dry-run against local `petlens_google_test`: 8 matches, 0 problems, `updated: 0`. Not applied.

## What a passing unit test does not show

The 1,000-file browser batch from an earlier commit used tiny files and local ids. It was not repeated here and it was not a Drive upload. ffprobe was run on a 160×120, 0.2 second generated clip, not on a research video.
