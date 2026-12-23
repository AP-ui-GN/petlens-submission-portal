# PetLens final release candidate report

Prepared: 22 Dec 2026, about 10:25 PM America/New_York.

This pass started from branch `cursor/controlled-integration-readiness-e680` at commit `b3c60c091a39a660c879679f63965c4096cd98e8`. The branch and commit matched the reported state. The working tree was clean.

Nothing was pushed, merged, or deployed. The operational Drive folder `Petlens Dataset`, the operational workbook `Data - PETLENS FORM`, and `PL-2026-0001` were not modified. Production intake stayed closed.

Live Google checks could not be repeated in this pass. Both the disposable refresh token and the local refresh token returned `invalid_grant`. No new Drive or Sheets write was attempted after that result.

## 1. Current branch and commit

| Item | Value |
| --- | --- |
| Branch | `cursor/controlled-integration-readiness-e680` |
| Starting commit | `b3c60c091a39a660c879679f63965c4096cd98e8` |
| Ending commit | `365225b00011b5544d0d7e6cdec088790b48c048` plus the follow-up commit that records this hash |
| Push, merge, deploy | Not done |

Changes since `391f0aa` are the gait-field migration, the disposable 1,000-video reconciliation, and the fixes in this report.

## 2. Work independently verified

- Repository state matched `b3c60c0` on `cursor/controlled-integration-readiness-e680`.
- The production readiness audit, consent note, deployment guides, upload limits, and sheet writer were read against the code.
- The researcher form was walked in the browser at desktop width and at 375 px. The form was not submitted, because the Google refresh token is expired.
- Metadata was traced in an automated pipeline test from PostgreSQL through admin detail, JSON/CSV export, and a mocked sheet mirror.
- Local staging of a 32 MiB file was measured against PostgreSQL. That measurement is not a Google Drive timing.
- Existing security, ZIP, grant, concurrency, recovery, and sheet-sync tests were re-run.
- Quality gates: `npm test` 171 passed, `npm run lint` passed, `npx tsc --noEmit` passed, `npm run build` passed, and the Python download client tests passed.

The previous disposable 1,000-video reconciliation remains the live evidence for `PL-2026-0016`. This pass did not change Drive upload placement, hash storage, or probe execution. It did change sheet columns and export shape, so the last live sheet sync is older than this revision. A new live sheet sync is blocked until the refresh token is replaced.

## 3. Defects discovered

1. Admin submission detail omitted dog breed, age, weight, identifying notes, the new gait fields, and additional researchers. Those values were stored, then disappeared from the admin record.
2. Additional researchers were stored in `submission_contributors` and were not written to the sheet mirror or the owner export.
3. A partial metadata update treated omitted fields as `not_provided` and cleared values that had already been saved.
4. The CSV export wrote breed as a bare value. An unknown breed and a blank breed both became an empty cell.
5. Dog identifying notes were on the dog sheet tab and absent from the video CSV.
6. At 375 px, the upload queue hid the file name. The row showed only size and status.
7. The pre-submit summary omitted dogs, additional researchers, and notes.
8. The deployment guide still said migrations stopped at `0014`.
9. The Google refresh tokens for the disposable environment and the local environment are expired. This is an external credential failure, not an application defect.

## 4. Defects fixed

1. Admin detail now shows dog facts, recording metadata, and additional researchers. A status other than `provided` is shown as that status.
2. `SUBMISSIONS` now has an `Additional researchers` column. The previous 12-column header can be upgraded. A mocked sync wrote `TEST DATA PI` onto the submission row.
3. An omitted metadata status now leaves the stored field unchanged. The pipeline test saved rear and run, then marked lighting `unknown`, and rear and run remained.
4. Breed is exported with its status. Dog notes are included in the CSV. Additional researchers are included only when the caller has `pii:read`. A dataset export still excludes `@`.
5. The mobile queue shows the file name with size and status. The summary lists dogs, additional researchers, and notes.
6. The deployment guide now requires migrations through `0020`. The sheet mapping note matches the headers the writer uses.

## 5. Full researcher workflow results

Browser walk on `http://localhost:3006/`, without submit:

| Step | Result |
| --- | --- |
| Open the portal | The first screen asks for researcher information before the dataset |
| Empty required fields | Name, email, organization, and field of research each showed a direct error. Research details stayed optional |
| Researcher name, email, organization | Accepted as TEST DATA |
| Create submission | Not submitted. The Google refresh token is expired |
| Dog information | Label, breed, age, weight, claimed id, and identifying notes are present. Unknown is a separate choice from not provided |
| Gait and recording metadata | Rear, Run, lighting unknown, and recording device not provided were selectable |
| Individual and multiple files | One MP4 entered the queue. Bulk selection remains on the form. A live multi-file upload was not repeated |
| ZIP archive | Not re-uploaded live in this pass. The previous disposable run extracted a valid ZIP and rejected an invalid one |
| Interrupt and resume | Not re-run live. The existing Drive resume test still passes with mocked Google calls |
| Failed upload recovery | Retry and `Record the files that were saved` appear only after a submit. They were not exercised live |
| Partial record and finalize | Not submitted live |
| Receipt and status | Not produced in this browser walk |

After the queue fix, the 375 px row showed `petlens-good.mp4` and `5.2 KB · Waiting`. The summary listed the dog, the additional researcher, and the notes.

## 6. Data pipeline verification

The pipeline test stored one video and then checked PostgreSQL, admin detail, export, and the mocked sheet.

| Field | Form and API | PostgreSQL | Sheet mirror | Export and admin |
| --- | --- | --- | --- | --- |
| Rear camera angle | Collected | `camera_angle_code = rear` | Video inventory column `Camera angle` | Admin and CSV |
| Run | Collected | `gait_type_code = run` | `Gait` | Admin and CSV |
| Walk, trot, front, side, left, right, lateral | Catalogs exist | Stored when provided | Same status columns | Same |
| Movement direction | Collected | Stored with status | Value and status columns | CSV and admin |
| Limb visibility | Collected | Stored with status | Value and status columns | CSV and admin |
| Whole-dog visibility | Collected | Stored with status | Value and status columns | CSV and admin |
| Camera position | Collected | Stored with status | Value and status columns | CSV and admin |
| Recording surface | Collected | Stored with status | Value and status columns | CSV and admin |
| Video quality | Collected | Stored with status | Value and status columns | CSV and admin |
| Lighting | Marked unknown | Status `unknown`, value null | Status `unknown`, blank value | CSV status `unknown` |
| Recording device | Left not provided | Status `not_provided` | Status `not_provided` | Admin and CSV |
| Breed, age, weight | Collected | Stored with status | `DOG ENTRIES` | CSV now includes breed status |
| Dog identifying notes | Collected | `dog_entries.notes` | `DOG ENTRIES.Notes` | Admin and CSV |
| Recording date and slow motion | Collected | Stored with status | Value and status columns | CSV and admin |
| Additional researchers | Collected | `submission_contributors` | `SUBMISSIONS.Additional researchers` | Admin. Owner export only |
| Organization | Collected | `organizations.name` | `SUBMISSIONS.organization` | Admin detail |

Unknown and not provided remained distinct in the pipeline test. A blank field is not stored as unknown.

Live confirmation that the disposable spreadsheet received the new `Additional researchers` column was not possible after the token expired.

## 7. Realistic upload capacity assessment

Configured defaults, from `src/lib/limits.ts` and the upload routes:

| Limit | Default |
| --- | --- |
| Individual file | 1 GiB |
| Submission | 8 GiB |
| Daily bytes | 750 GiB, or `UPLOAD_MAX_DAILY_BYTES` |
| Submissions per email per day | 20 |
| Archive entries | 2,000 |
| Archive expanded bytes | 8 GiB |
| Compression ratio | 100 |
| Archive depth | 3 |
| Browser file concurrency | 1, capped at 4 |
| Browser chunk | 256 KiB |
| Server chunk maximum | 2 MiB |
| Upload start requests | 5,000 per IP per minute |
| Upload chunk requests | 20,000 per IP per minute |
| Chunk request duration | 300 seconds |
| Supported videos | `.mp4`, `.mov`, `.avi` |

Measured in this pass, local PostgreSQL staging only:

| File | Stage time | Store time | Hash | Size | Heap |
| --- | --- | --- | --- | --- | --- |
| 32 MiB synthetic MP4 with a real header | 292 ms | 295 ms | Matched | Matched | 12 MB |

That file was padded after a real MP4 header so staging had to move 32 MiB. It is not a camera recording, and it did not go to Google Drive.

Earlier live disposable evidence, reused because Drive placement and hashing were not changed:

- 1,000 synthetic clips of about 4.7 KB reconciled across PostgreSQL, Drive, and Sheets.
- Probe drain of that backlog took 560,109 ms.
- Those timings are not real-world video timings.

Capacity estimate, limited to what was measured:

- Local staging can accept a 32 MiB file and keep the stored hash equal to the source hash.
- A 1 GiB file is within the configured limit. It was not uploaded in this pass.
- In-progress bytes live in `upload_chunks`. A submission near the 8 GiB limit needs that much free database storage until the chunks are deleted after Drive storage.
- Default browser concurrency is one file at a time. Raising `UPLOAD_BATCH_SIZE` above 4 has no effect in the form.

Limits that still need a disposable Google test with representative files:

- One file near 1 GiB.
- Several concurrent researcher sessions against Drive.
- Drive HTTP 429 during a large resumable upload. The code retries a chunk up to three times. That retry was not measured against a live quota error in this pass.
- Worker probe time for real gait videos. The previous probes were 200 ms because the clips were 0.2 seconds long.
- Database growth while several multi-gigabyte uploads are unfinished.

## 8. Security findings

No new authorization bypass was confirmed.

Re-run and still passing:

- Dataset users export only granted approved videos and cannot open admin records.
- The default CSV excludes researcher email. A tampered download token is rejected.
- ZIP inspection rejects path traversal, symlinks, encryption, a fake ZIP, a zip bomb, and too many entries.
- State-changing requests require a matching Origin. Forwarded addresses are ignored unless the proxy is trusted.
- Admin sign-in attempts are rate limited. Expired sessions are ignored.
- Google ID tokens are rejected for a bad audience, issuer, signature, or expiry.
- Production create stays closed while consent is the placeholder or the permission catalog is missing.
- Logs redact database URLs, client secrets, and bearer tokens.

The additional-researcher export is limited to callers with `pii:read`. A dataset CSV still contains no `@`.

OAuth credentials are present in local env files and were not printed. Both refresh attempts failed with `invalid_grant`. Production must not start with those tokens.

## 9. Google integration results

New live Google results: none. Preflight stopped with `Google access has expired. Nothing was saved.`

Mocked and previously verified behavior that this revision still relies on:

- Submission folders are created under the configured incoming folder. The app does not create the dataset root.
- A repeated original filename is stored as a second Drive object.
- A dropped chunk resumes from the last confirmed byte in the mocked Drive test.
- Sheet writes extend rows and columns before writing.
- A repeated sync does not append a second submission row.
- `archive.extract` and `sheets.sync` are claimed ahead of `video.probe`.
- A job whose lease expires returns to the queue. The worker renews a running lease every 20 seconds.
- PostgreSQL remains authoritative. The sheet is the mirror.

The last live disposable reconciliation, from the previous audit, found 1,000 Drive ids, 1,000 hashes, 1,000 successful probes, and 1,000 sheet rows for `PL-2026-0016`. That sheet sync happened before the `Additional researchers` column. It was not repeated here.

## 10. Production infrastructure status

| Item | Actual state |
| --- | --- |
| Hosting | Not deployed. No production host is configured in this workspace |
| Domain | Not configured |
| HTTPS | Not terminated here. The app expects a proxy |
| PostgreSQL | Local Postgres is running. Production needs an external Postgres 16 database |
| Migrations | Files `0001` through `0020` exist. Tests applied them to `petlens_test` |
| Google OAuth | Refresh tokens currently fail with `invalid_grant` |
| Drive and Sheets | Code is present. Live access is blocked by the expired token |
| Worker | `src/server/worker.ts` exists. It is not running as a production service |
| Environment variables | Names are listed in `.env.example`. Values were not copied into this report |
| Persistent storage | Finished videos belong in Drive. In-progress chunks belong in Postgres |
| Backups | `docs/BACKUP.md` describes `pg_dump`. A production restore was not run |
| Restore testing | An earlier drill used `petlens_restore_drill`. That is not a production restore |
| Logging | JSON logs with redaction. No separate log host is configured |
| Monitoring | `/api/health` returned ok. `/api/health/ready` returned not ready because this local process does not have the Drive folder ids loaded |
| Error reporting | No external error service is configured |
| Admin access | Admin routes exist. Production admin sign-in needs a valid Google client |
| Recovery docs | Deployment, backup, and disposable setup notes exist |
| Docker | Not installed in this workspace. Images were not built here |

## 11. Remaining blockers

CRITICAL — must fix before launch:

1. Replace the expired Google refresh token for `petlens.app@gmail.com`. Until then, Drive and Sheets cannot accept a submission.
2. Keep production intake closed. Consent is still `placeholder-not-for-production`.
3. Do not treat the five permission answers as granted. New submissions still store `not_provided`.
4. Install an approved usage-permission catalog before production create can succeed.

REQUIRED — must complete before institutional intake:

1. PetLens must supply approved consent wording and retire the placeholder.
2. PetLens must decide the five permission questions and how each answer is collected.
3. PetLens must approve the camera, gait, and recording catalogs.
4. Choose a host, domain, HTTPS proxy, and production Postgres. Apply migrations through `0020`.
5. Put secrets in the host secret store. Do not commit them.
6. After the token is replaced, run one disposable upload with representative video sizes, then sync the disposable sheet and confirm the new columns.
7. Run a production backup and restore drill on the chosen database.
8. Push only after explicit approval, then confirm remote CI.

RECOMMENDED — improves reliability:

1. Add an external log and error destination.
2. Probe the worker health port from the host.
3. Measure Drive upload time for files closer to the 1 GiB limit.
4. Decide whether `UPLOAD_BATCH_SIZE` should stay at 1 for institutional batches.

FUTURE — can safely wait:

1. A separate dog-owner person record.
2. Health history and free-form research questionnaires.
3. Incremental sheet sync for very large workbooks.
4. The 9 failed probes on `PL-2026-0001`. Those files were left unchanged.

## 12. Exact instructions for external setup

Do these outside the repository. Do not paste secret values into chat or a commit.

1. In Google Cloud, open the OAuth client used by `petlens.app@gmail.com`. If the consent screen is still in Testing, the refresh token expires after seven days. Moving the screen out of Testing is a Google verification decision.
2. Sign in as `petlens.app@gmail.com` and issue a new refresh token with Drive and Sheets access. Store the client id, client secret, and refresh token in the host secret store.
3. For a controlled test, keep using `PetLens Disposable Test Dataset` and `PetLens Disposable Test Sheet`. Follow `docs/PETLENS_DISPOSABLE_GOOGLE_SETUP.md`. Do not point the test at `Petlens Dataset` or `Data - PETLENS FORM`.
4. Create Postgres 16. Create `petlens_migrator` and `petlens_app`. Put the migrator URL in `DATABASE_MIGRATE_URL` and the app URL in `DATABASE_URL`.
5. Generate a 32-byte `PETLENS_DATA_KEY`. Store it outside the database dump.
6. Build the web and worker images from the same revision. Apply migrations with the worker image before the web process serves traffic.
7. Terminate HTTPS at the proxy. Set `PETLENS_TRUST_PROXY=1` only if the proxy overwrites forwarded headers.
8. Set `PETLENS_ENV=production` only after approved consent and the permission catalog are installed. Until then, leave production intake closed.
9. Schedule `pg_dump` of `DATABASE_MIGRATE_URL`. Restore that dump into a separate database and confirm the worker can resume queued jobs.
10. After the new token works, run `npx tsx scripts/controlled-google-integration.ts` against the disposable env file. Stop if preflight does not pass.

## 13. Recommended launch sequence

1. Review this local release candidate. Do not merge it yet.
2. Replace the Google refresh token and repeat the disposable preflight.
3. Upload representative videos to the disposable dataset and confirm Drive ids, hashes, sheet rows, and the new metadata columns.
4. Install approved consent, permission questions, and the usage-permission catalog.
5. Provision the host, HTTPS, Postgres, secrets, backups, and worker.
6. Deploy with production intake still closed. Confirm `/api/health/ready`.
7. Open institutional intake only after those authorization decisions are recorded.

## Verdicts

SAFE FOR INDEPENDENT REVIEW. The fixes, tests, and this report are available locally.

SAFE TO MERGE. Not yet. The work is unpushed, the Google token is expired, and production blockers remain.

SAFE FOR CONTROLLED EXTERNAL TESTING. Not until the disposable refresh token is replaced. After that, testing stays on the disposable Drive and spreadsheet, with synthetic or approved test files.

SAFE FOR INSTITUTIONAL RESEARCH SUBMISSIONS. No. Placeholder consent, uncollected permissions, and closed production intake remain.

READY FOR PRODUCTION DEPLOYMENT. No. The application is not deployed, the Google token is expired, and the authorization decisions are still open.
