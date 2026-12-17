# Production readiness

Verdict: **NOT READY** for institutional use. The code on this branch is safe to merge into `cursor/pr2-audit-fixes-e680`. That merge does not deploy the portal and does not turn production intake on. See `docs/OWNER_ACTION_CHECKLIST.md`.

Date: 16 Dec 2026, America/New_York.

The portal can create a submission in development, store files in a disposable database, and keep a placeholder consent acceptance tied to that submission. It cannot yet be handed to an outside institution. With `PETLENS_ENV=production`, create is refused while the current consent version is the placeholder or while no permission code with a granted, denied, or limited disposition exists. No approved wording file and no official permission file were in the repository. No host is configured. Live Drive and Sheets were not exercised in this pass. The OAuth secret that was pasted into chat still needs rotation by the owner.

## Evidence

- `npm run lint` and `npx tsc --noEmit` passed on 16 Dec 2026, evening, America/New_York.
- `npm test`: 92 tests, 43 suites, 0 failed, about 3 minutes 3 seconds, database `petlens_test`.
- `npm run build` passed.
- Production create against the API, with Google credentials blanked for that call, returned 400 while the placeholder consent was current. It did not say the submission was saved. After a disposable test version and two disposable permission codes were inserted into `petlens_test`, the same API returned 503 because Google was not connected. Those test rows were retired or removed. They are not approved wording.
- GitHub Actions on `6b1a980` passed verify, browser, and Docker. This consent change has not been through that workflow yet.
- Container backfill remains unapplied. `PL-2026-0001` was not modified.

## What a passing unit test does not show

The 1,000-file browser batch from an earlier commit used tiny files and local ids. It was not repeated here and it was not a Drive upload. ffprobe was run on a 160×120, 0.2 second generated clip, not on a research video.
