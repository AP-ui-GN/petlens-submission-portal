# PetLens production readiness audit

Prepared: 22 Dec 2026, about 9:40 PM America/New_York.

This audit started from branch `cursor/controlled-integration-readiness-e680` at commit `391f0aab2f45184efa9dd926b23dfece138cec38`. The branch and commit matched the reported state. The working tree was clean.

Live Google checks used only the disposable Drive root `PetLens Disposable Test Dataset` and the disposable spreadsheet `PetLens Disposable Test Sheet`, after a read-only preflight as `petlens.app@gmail.com`. The operational Drive, `Data - PETLENS FORM`, and `PL-2026-0001` were not modified. Nothing was pushed, merged, or deployed.

Synthetic clips were about 4.7 KB and 0.2 seconds long. Their timings are not real-world video timings.

## A. Current branch and commit

| Item | Value |
| --- | --- |
| Branch | `cursor/controlled-integration-readiness-e680` |
| Starting commit | `391f0aab2f45184efa9dd926b23dfece138cec38` |
| Ending commit | recorded by the local commit that contains this report |
| Push, merge, deploy | Not done |

## B. Defects discovered

1. A rejected invalid ZIP on the Drive upload path marked the archive `rejected` but left the upload session `uploading`. Normal finalization then stayed blocked. Live recovery submission `PL-2026-0018` reproduced this.
2. The research catalogs still offered only Side/Front and Walk/Trot. Movement, limb visibility, camera position, quality, lighting, recording device, dog notes, and additional researchers were not collected.
3. The previous 1,000-video disposable submission had 1,000 stored videos and no technical probe results. 1,917 probe jobs were still queued.
4. A wider video inventory needs more than the default 26 sheet columns. A write past that grid would fail the same way the earlier 1,000-row write failed.

Browser refresh previously restored the submission id and token but not the uploaded file list. The form now reloads completed uploads for that submission. This was implemented from the code path; a browser refresh during an in-progress upload was not re-run in this audit.

## C. Defects fixed

1. Rejecting an invalid ZIP now marks the open upload session `failed` and releases its reserved bytes. A later live recovery submission, `PL-2026-0019`, finalized after the invalid ZIP was rejected and the valid ZIP was extracted.
2. Migration `0020_gait_research_fields.sql` adds the gait-research fields, catalogs, and optional additional researchers. Unknown remains a status. A blank field stays `not_provided`.
3. The disposable probe queue was drained. All 1,000 videos on `PL-2026-0016` now have successful technical metadata.
4. Sheet writes extend columns as well as rows before writing.
5. The research mirror, CSV export, and form now carry the new fields. Existing sheet headers can be upgraded.

## D. Tests performed and actual results

Local automated tests, after the ZIP fix:

`npm test`: 170 passed, 0 failed.

`npm run lint`: passed.

`npx tsc --noEmit`: passed.

`npm run build`: passed.

These automated tests include mocked Google calls. They are not live Google results.

Live disposable checks that ran in this audit:

- Preflight passed before writes.
- Probe drain processed 1,917 jobs in 560,109 ms.
- Reconciliation checked every Drive file for the 100-video, 500-video, and 1,000-video submissions.
- A second sheet sync left 1,984 unique video rows, including 1,000 rows for `PL-2026-0016`.
- Live recovery: resumable upload returned `more` and then completed; invalid ZIP rejected; valid ZIP extracted; finalization succeeded after the ZIP fix.

Browser review on `http://localhost:3006/` confirmed the new fields on desktop and at 375 px width. The form was not submitted in that review.

Not re-run as new live uploads in this audit: fresh 100-video and 500-video upload batches. Those submissions were uploaded in the previous disposable run and were rechecked here against PostgreSQL, Drive, and Sheets.

## E. 1,000-video reconciliation

Submission `PL-2026-0016`:

| Check | Result |
| --- | --- |
| PostgreSQL videos | 1,000 |
| Distinct Drive ids | 1,000 |
| Hashes present | 1,000 |
| Drive files found, not trashed | 1,000 |
| Drive size mismatches | 0 |
| Successful probes | 1,000 |
| Probe duration | 200 ms for every file |
| Sheet rows | 1,000 |
| Sheet video ids match database | Yes |

The same reconciliation passed for `PL-2026-0013` with 100 videos and `PL-2026-0015` with 500 videos.

Across finalized disposable submissions, PostgreSQL held 1,984 stored videos and the sheet held 1,984 video rows.

## F. Background queue drainage

Before the drain: 1,917 `video.probe` jobs queued, 9 failed, 75 succeeded.

After the drain: 0 queued, 0 running, 9 failed, 1,992 succeeded.

The 9 failed probes belong to `PL-2026-0001`. Those files failed earlier with `moov atom not found`. They were not retried, because that submission was out of scope.

Archive extraction jobs: 3 succeeded, 0 queued.

Sheet sync jobs: 14 succeeded, 0 queued.

No job remained `running`.

## G. Google Drive and Sheets integrity

Every checked Drive file id existed, was not trashed, and matched the stored byte size. Duplicate original filenames in the earlier stress run already had distinct Drive ids; this audit rechecked the stored ids rather than uploading those batches again.

The disposable video inventory header now has 37 columns. The sheet grid was extended for that width. A repeated sync kept 1,984 unique video ids and did not add a second row for `PL-2026-0016`.

PostgreSQL remains the source of truth. The sheet is the mirror.

## H. Research data model completeness

Collected now, each with `provided`, `unknown`, `not_provided`, or `not_applicable`:

- Camera angle: Side, Front, Rear, Left side, Right side, Lateral, Other. The existing `side` code was kept for historical rows.
- Gait: Walk, Trot, Run, Other.
- Movement direction, visible limbs, whole-dog visibility.
- Camera position, video quality, lighting, recording device.
- Recording date, surface, and slow motion, which already existed.
- Dog label, breed, age, weight, claimed dog id, and identifying notes.
- Optional additional researchers: principal investigator, contributor, or research assistant. The original contact remains the submission owner.

Unknown is not stored as a catalog code. A researcher can mark a fact unknown instead of guessing.

Not added: a separate dog-owner person record, health history, and free-form research questionnaires. Those remain future decisions.

## I. Researcher experience

The form still collects researcher and organization details first. The file step now includes optional additional researchers, dog identifying notes, and the gait recording fields. Each field can be left not provided or marked unknown.

Bulk file selection, ZIP upload, progress, retry, and explicit partial recording remain. After a refresh, completed uploads for the saved submission are restored. Files that never finished still have to be selected again.

The browser review did not submit a live upload. Receipt counts were verified in the previous hardening pass and by the stored-file count tests.

## J. Security assessment

No new authorization bypass was confirmed in this audit. Upload tokens, admin roles, dataset grants, ZIP path checks, and production consent gates were left in place.

A rejected ZIP no longer leaves an open upload session. That was a recovery defect, not an access-control bypass.

The 9 failed probes on `PL-2026-0001` were not modified.

## K. Remaining production blockers

1. Consent text is still `placeholder-not-for-production`. This phase did not build a consent workflow, and the production gate remains closed.
2. The five permission answers are still stored as `not_provided`. Missing permission is not approval.
3. The usage-permission catalog is not installed.
4. Production intake remains closed.
5. These commits are local and unpushed, so remote CI has not run.
6. Live timings are for small synthetic files only.
7. `PL-2026-0001` still has 9 failed probes from invalid earlier files.

## L. Steps before institutional launch

1. Install approved consent wording and retire the placeholder.
2. Decide and collect the five permission answers without treating a blank answer as approval.
3. Install the approved usage-permission catalog.
4. Have PetLens review the new camera, gait, and recording catalogs.
5. Push only after explicit approval, then run remote CI.
6. Repeat a controlled disposable upload with representative video sizes before opening institutional intake.
7. Keep operational Drive and `Data - PETLENS FORM` untouched until that review is complete.

## Verdicts

SAFE FOR INDEPENDENT REVIEW. The audit, fixes, tests, and disposable reconciliation are available for review.

SAFE TO MERGE. Not yet. The work is unpushed, and production blockers remain.

SAFE FOR CONTROLLED EXTERNAL TESTING. Yes, only on the disposable Drive and disposable spreadsheet, with synthetic files.

SAFE FOR INSTITUTIONAL RESEARCH SUBMISSIONS. No. Placeholder consent, uncollected permissions, and closed production intake remain.

READY FOR PRODUCTION DEPLOYMENT. No. The same blockers remain, and this revision has not been deployed.
