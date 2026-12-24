# PetLens final stress test and hardening report

Prepared: 21 Dec 2026, about 11:45 PM America/New_York.

This report separates live Google results, local database tests, mocked Google tests, and browser checks. A mocked timing is not a live Google timing.

## 1. Starting commit and branch

| Item | Value |
| --- | --- |
| Branch | `cursor/controlled-integration-readiness-e680` |
| Starting commit | `3a27332fb64aa164a3d4f109ca4d06149f870c9f` |
| Working tree at start | Clean |
| Push, merge, deploy | Not done |
| Operational Drive and `Data - PETLENS FORM` | Not used |

Live Google work used only `.env.disposable.local`. Preflight required account `petlens.app@gmail.com`, Drive root `PetLens Disposable Test Dataset`, and spreadsheet `PetLens Disposable Test Sheet`. The disposable database was `petlens_live_disposable`. Automated tests used `petlens_test`.

## 2. Architecture findings

PostgreSQL remains the source of truth. Drive stores file bytes. Sheets is a mirror.

The submission has one researcher contact, identified by email, and one organization name. That is enough for a single responsible contact to submit files. It is not a record of a principal investigator, contributing researchers, or research assistants. No schema change was made for additional researchers. The smallest later migration, if PetLens requires it, is a `submission_contributors` table with submission id, name, email, and role. It should not replace the existing contact row.

`OWNER DATA` is not a dog-owner register. The sheet writes the submission id, the name recorded on that submission, the researcher email, and the submission time. There is no owner table.

A repeated create with the same idempotency key previously returned no upload token, so a lost create response left the researcher unable to upload. An unfinished submission now issues a new upload token when the same email repeats the create. A different email does not receive a token. The previous token stops working. The reissue is audited.

Drive folder preparation now runs again when a create is repeated, so a create that saved the database row and then failed before the folder existed can recover.

## 3. Research data model findings

One submission can contain several dogs. One dog entry can have several recordings. Each new dog entry creates a new `DOG-…` id. A shared label does not merge dogs. A claimed dog id stays a pending candidate until an administrator confirms the link. Local tests confirmed that two submissions with the label `Maple` kept separate dog ids, and that one submission can hold two dogs with the same label.

Camera catalog rows currently active: `side`, `front`. Proposed categories, not inserted: rear, left side, right side, general side, unknown, other. Historical recordings keep their stored codes. Adding a code later does not rewrite old rows. `unknown` can already be recorded as a field status without a catalog code.

Gait catalog rows currently active: `walk`, `trot`. Proposed categories, not inserted: run, and other if PetLens approves that word. `unknown` is already a field status.

The recording model already separates gait, camera angle, surface, recording date, and slow motion. It does not store limb visibility, direction of movement, or a recording-quality grade. Those fields were not added.

The model is not yet suitable for institutional gait research that needs rear and lateral angles, run, or those missing recording facts.

## 4. Bugs reproduced

1. A later submission from the same email changed the researcher name shown for an earlier finalized submission. The sheet read `researchers.full_name`, and create overwrote that name.
2. Repeating create after a lost response returned the same submission and a null upload token.
3. Finalization succeeded while another upload session was still reserved. The unfinished file could then no longer be stored, because the submission was frozen.
4. The form finalized a partial submission and told the researcher to retry failed files. Retry after finalization was rejected.
5. A Drive chunk upload failed immediately on HTTP 429.
6. A live sheet write of more than 1000 rows failed with HTTP 400. New tabs are created with a 1000-row grid. The 1000-video submission uploaded and finalized, then the mirror stopped after 999 video rows.
7. After that large upload, archive extraction and sheet sync waited behind 1928 queued video probes, because jobs were claimed in id order.
8. The receipt and the research mirror counted reserved videos that were never stored. A browser submission with one stored video and one rejected file reported 2 videos received.

Dog-label isolation, ZIP path traversal, ZIP bombs, and admin search injection did not reproduce as defects.

## 5. Bugs fixed

1. Submission name, owner-data name, admin display, and export name now come from `consent_records.accepted_name` for that submission.
2. Repeating create for an unfinished submission with the same email returns a new upload token.
3. Finalization with no reported failures refuses to proceed while an upload is reserved, uploading, or finalizing. An explicit partial finalization aborts those unfinished sessions and marks the submission partial.
4. The form no longer finalizes when some files failed. It keeps the submission open and offers `Record the files that were saved`.
5. Drive chunk upload, offset query, and resumable-session start retry HTTP 429 and HTTP 500.
6. A sheet write first extends the tab when the grid is too small.
7. The worker claims `archive.extract`, then `sheets.sync`, then other jobs.
8. Receipt counts and the research mirror include only videos and documents whose storage status is `stored` or `verified`.

No database migration was added. Catalog rows were not changed.

## 6. Files changed

- `src/server/services/submissions.ts`
- `src/app/api/submissions/route.ts`
- `src/components/submission-form.tsx`
- `src/server/google/sheets-mirror.ts`
- `src/server/google/workbook-tabs.ts`
- `src/server/google/sheet-grid.ts`
- `src/server/google/ranges.ts`
- `src/server/storage/adapters/google-drive.ts`
- `src/server/jobs/queue.ts`
- `src/server/services/admin-queries.ts`
- `src/server/services/exports.ts`
- `tests/hardening/repro.test.ts`
- `tests/hardening/concurrency-security.test.ts`
- `tests/hardening/sheet-grid.test.ts`
- `tests/integration/foundation.test.ts`
- `tests/uploads/finalize-freeze.test.ts`
- `tests/jobs/lease.test.ts`
- `tests/sheets/sync-measure.test.ts`
- `tests/drive/isolation.test.ts`
- `scripts/hardening-live-stress.ts`
- `scripts/hardening-live-recovery.ts`
- `docs/PETLENS_CONSENT_AND_PERMISSION_READINESS.md`
- `docs/PETLENS_FINAL_STRESS_TEST_AND_HARDENING_REPORT.md`

## 7. Regression tests added

- Earlier submission keeps the name recorded at consent.
- Repeated create returns a usable token, invalidates the previous token, and refuses a different email.
- Finalization is refused while another upload is open, and an explicit partial finalization aborts that upload.
- A reserved video that was never stored is not counted and is not written to the video mirror.
- Dogs that share a label are not merged.
- A Drive chunk retries after HTTP 429.
- 50 simultaneous creates keep unique submission ids, and one token cannot open another submission.
- Two finalize requests leave one finalize audit event.
- Concurrent workers do not claim the same jobs.
- Admin search treats injection text as data.
- Sheet grid growth appends rows only when the write needs them.
- Archive extraction and sheet sync are claimed before a probe backlog.

## 8. Full test results

Local automated tests, not live Google:

`npm test`: 167 passed, 0 failed.

`npm run lint`: passed.

`npx tsc --noEmit`: passed.

The suite includes mocked Sheets and Drive tests, local PostgreSQL tests, and ZIP inspection tests. Those are not live Google measurements.

## 9. Upload stress test results

Live disposable Google uploads used one ffmpeg-generated MP4, 4726 bytes, reused for each file. Every seventh file used the original name `same.mp4`. Each stored object kept size 4726 and the source SHA-256. Drive file ids were unique, including the repeated filename.

| Videos | Upload time | Average per video | Failed | Drive ids | Sheet rows for that submission | Sheets sync | HTTP 429 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1,093 ms | 1,093 ms | 0 | 1 | 1 | 3,218 ms | 0 |
| 10 | 8,605 ms | 861 ms | 0 | 10 | 10 | 3,204 ms | 0 |
| 25 | 20,524 ms | 821 ms | 0 | 25 | 25 | 3,290 ms | 0 |
| 50 | 42,119 ms | 842 ms | 0 | 50 | 50 | 3,319 ms | 0 |
| 100 | 81,817 ms | 818 ms | 0 | 100 | 100 | 3,652 ms | 0 |
| 250 | 199,004 ms | 796 ms | 0 | 250 | 250 | 3,334 ms | 0 |
| 500 | 397,746 ms | 795 ms | 0 | 500 | 500 | 4,698 ms | 0 |
| 1,000 | 802 s from first stored file to last stored file | 802 ms | 0 | 1,000 | 1,000 after the grid fix | first sync failed; retry 7,522 ms | the sync failure was HTTP 400 |

The 1,000-video stage stored 1,000 videos between 10:59 PM and 11:12 PM America/New_York, with 1,000 distinct Drive ids and no missing hashes. The stress script printed its stage summary only after sync, so the 802 second span comes from `storage_objects.stored_at`. The first sheet sync failed because `VIDEO INVENTORY` had a 1,000-row grid. After the grid fix, the retry wrote all 1,000 rows for `PL-2026-0016`. The sheet then held 1,984 video rows, matching 1,984 finalized videos in PostgreSQL.

Heap change during the successful stages stayed within a few megabytes. CPU was not measured separately.

These files are short synthetic clips. They prove the portal path, not the time required for large research videos.

Local reservation of 1,000 video rows remains a database test, not a Drive test.

## 10. Concurrency results

Local tests, not live Google:

- 50 simultaneous creates produced 50 unique submission ids.
- A token from one submission did not authorize another submission.
- Two simultaneous finalize calls left the submission finalized once.
- Two workers did not claim the same job.
- A reservation that wins a race with finalization leaves the submission open. Finalization that wins rejects the later reservation.

Live concurrent browser users were not run. The 50-submission test is a local database test.

## 11. Worker failure and recovery results

Local lease tests still show that only the lease owner can finish a job, and that an expired lease can be reclaimed.

Live recovery on the disposable account:

- A resumable upload returned `more` after the first chunk and completed after resume.
- An invalid ZIP was rejected.
- A valid ZIP was stored. Finalization stayed blocked while the archive was still `uploaded`.
- After job priority changed, the live worker claimed `archive.extract` before the probe backlog. The valid archive became `extracted`. The invalid archive stayed `rejected`.

1,928 probe jobs from the large upload were still queued after that check. Probe completion for the 1,000-video submission was not drained in this pass.

## 12. ZIP security results

Local ZIP tests, not live Google, still reject path traversal, absolute paths, damaged archives, ZIP bombs, excessive entry counts, and nested archives beyond the depth limit. A nested ZIP can extract the inner video. The live invalid ZIP was rejected and did not block later work after it was marked rejected.

## 13. Google Drive live measurements

Live disposable Drive, synthetic MP4 files:

- Stages from 1 through 500 videos completed with zero failed uploads.
- The 1,000-video stage stored 1,000 files with matching size and hash.
- Repeated original filenames received distinct Drive ids.
- Resumable interrupt and resume completed.
- Files were stored under the disposable submission tree. Preflight refused the operational root before writes.

Upload time grew roughly linearly, about 0.8 seconds per small synthetic file on this account and network. That rate must not be applied to large field videos.

## 14. Google Sheets live measurements

Live disposable Sheets:

| Videos in the stage submission | Sync time | Result |
| ---: | ---: | --- |
| 25 | 3,290 ms | matched |
| 50 | 3,319 ms | matched |
| 100 | 3,652 ms | matched |
| 250 | 3,334 ms | matched |
| 500 | 4,698 ms | matched |
| 1,000 | first attempt failed; retry 7,522 ms | matched after the grid grew to 1,985 rows |

No HTTP 429 was recorded during the successful stress stages. The 1,000-row failure was HTTP 400 from writing past the default grid, not a quota error.

Mocked sync measurements in `tests/sheets/sync-measure.test.ts` are local and are not live Google timings.

## 15. Security findings

Local checks:

- A submission token cannot read another submission.
- Admin search uses bound parameters. The payload `%' OR 1=1 --` returned no rows.
- ZIP traversal and absolute paths stay rejected.
- Logs redact database URLs, bearer tokens, and Google refresh tokens.
- Production intake remains closed without approved consent and permission codes.
- State-changing requests still require a matching Origin.

Repeating create reissues the upload token. Anyone who can replay that create request with the same idempotency key and email can obtain the new token. The idempotency key is stored in the browser session, not in the submission URL.

No live attack was made against Google or any other external service.

## 16. Database integrity results

After the live stages and the repaired sync:

- Finalized disposable videos: 1,984.
- Sheet video rows: 1,984.
- `PL-2026-0016`: 1,000 videos, 1,000 Drive ids, 1,000 sheet rows.
- Sheet sync state for the finalized disposable submissions was `synced` after the retry.

A failed sheet write did not delete the PostgreSQL videos. The retry completed the mirror.

## 17. Remaining research requirements

- Approve camera codes before adding rear, left, right, general side, or other.
- Approve gait codes before adding run or other.
- Decide whether limb visibility, direction of movement, and recording quality are required.
- Decide whether dog owners are distinct from the researcher contact.
- Decide whether a submission needs more than one researcher.
- Collect the five permission decisions. They remain `not_provided`.
- Replace the placeholder consent text.

## 18. Remaining risks

- Consent is still `placeholder-not-for-production`.
- Permission answers remain `not_provided`.
- The camera and gait catalogs are still the example lists.
- Probe jobs from a large submission can remain queued for a long time. Extraction and sheet sync now run first, but technical metadata can lag.
- Live timings used small synthetic files.
- The 1,000-video sheet sync succeeded only after the grid fix and a retry.
- A create retry rotates the upload token.
- Browser verification used a local skip-Drive server. It did not upload those two files to Google.
- This work was not pushed, so remote CI has not run on these commits.

## 19. Exact launch blockers

1. Approved consent wording is not installed.
2. The five permission decisions are not collected, and `not_provided` is not approval.
3. The usage-permission catalog is not installed.
4. Production intake remains closed.
5. The research catalogs do not yet contain the camera angles and gaits an institutional gait study may need.
6. PetLens has not approved owner, contributor, or additional recording fields.
7. These commits are local and unpushed.

## Final verdicts

A. Safe for independent code review: YES. The changes are local, the defects above were reproduced, and the automated suite passed.

B. Safe to merge: NO. The branch was not pushed, remote CI has not run, and consent plus permission launch blockers remain. Merge was not requested.

C. Safe for controlled external integration testing: YES, only against the disposable Drive root and disposable spreadsheet, with synthetic files. Operational resources must stay untouched.

D. Safe for institutional research submissions: NO. Placeholder consent, uncollected permissions, and incomplete research catalogs are still launch blockers.

E. Can reliably handle 100-video submissions: YES. Live disposable upload of 100 synthetic videos stored 100 Drive ids, kept the source hash, and wrote 100 matching sheet rows, with 0 failures and 0 HTTP 429 responses.

F. Can reliably handle 500-video submissions: YES. Live disposable upload of 500 synthetic videos stored 500 Drive ids and wrote 500 matching sheet rows in 4,698 ms, with 0 failures and 0 HTTP 429 responses.

G. Can reliably handle 1,000-video submissions: YES, after the sheet-grid fix. The live upload stored 1,000 videos with matching hashes and Drive ids. The first sync failed at the 1,000-row grid. After the fix, retry wrote 1,000 rows for that submission, and the sheet total matched PostgreSQL. Probe jobs for that submission were not fully processed in this pass. The evidence is for small synthetic files.

H. Is the research data model suitable for institutional gait research: NO. The active catalogs are front and side, and walk and trot. Rear and lateral angles, run, limb visibility, direction, recording quality, dog-owner identity, and multiple researchers are not recorded. Unknown status exists, but that does not replace an approved catalog.
