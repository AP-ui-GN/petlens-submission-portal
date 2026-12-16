# Final production audit

Date: 15 Dec 2026, America/New_York. Branch `cursor/production-readiness-e680`, commit `68cc1af`. Working tree was clean at the start of this audit. PR #5 is open. Nothing was merged, deployed, or written to Drive or Sheets for this audit.

This document does not replace `docs/PR2_INDEPENDENT_AUDIT.md` or `docs/FINAL_INTEGRATION_REVIEW.md`.

## 1. Executive summary

The portal can take a researcher through a two-step form, store files under the existing `01 - Incoming Videos` folder, and mirror one synthetic submission onto six reporting tabs. That was shown once, with small files, on 15 Dec 2026 (`PL-2026-0001`).

It is not ready for universities to depend on. Consent text is still a placeholder. Permission codes are not installed. The OAuth secret that was pasted into chat has not been rotated, and the consent screen is still in Testing, so the refresh token expires in seven days. Thousands of video files have not been uploaded. Docker has not been built. Admin sign-in trusts Google's `tokeninfo` endpoint instead of verifying the ID token locally.

**Verdict: NOT READY FOR PRODUCTION.**

## 2. Verified repository state

| Claim | Audit result |
| --- | --- |
| Branch and commit `68cc1af` | Confirmed. Working tree clean. |
| PR #2, PR #3, and the later readiness commits are in this branch | Confirmed. `d833c9f` and `68cc1af` are both ancestors of HEAD. |
| `scripts/insert-consent.ts` installs wording without a code change | Confirmed. It requires `DATABASE_MIGRATE_URL`, refuses a `placeholder` label, and does not retire older versions. It was not run, because no approved wording was supplied. |
| Migration `0013` adds `disposition` | Confirmed in `migrations/0013_permission_disposition.sql`. `petlens_restore_drill` contains that filename. |
| Granted, denied, and limited are representable | Partial. Those three values exist on `usage_permission_types.disposition`. A submission can also be `not_provided` or `unknown`. There is no separate "needs clarification" value. `unspecified` may still have `allows_dataset_access = true`. |
| Restore drill into `petlens_restore_drill` | Confirmed. That database has 13 migration rows. The source database was not dropped. |
| Worker empty-queue shutdown | Confirmed earlier on 15 Dec 2026: log lines `worker.batch` count 0 and `worker.stop` after SIGINT. This audit did not start the worker again. `petlens` and `petlens_google_test` both have zero jobs now. |
| No `GOCSPX-` in tracked files, `.env.local` gitignored | Confirmed. `.gitignore` line `.env*` ignores `.env.local`. |
| 60 automated tests and 7 Python tests | Re-run during this audit. See section 12. |
| 500-row reservation | This audit's suite printed `scale 500 rows 953ms heapDeltaMb 8`. That inserts database rows. It does not upload 500 videos. |
| Live Google writes during this audit | None. `PL-2026-0001` is still `finalized` in `petlens_google_test`. |

## 3. Architecture assessment

The shape is right for this product: Next.js for the form and API, Postgres as the record, Drive for bytes, Sheets as a mirror, and a separate worker. Researcher accounts were correctly left out.

The storage provider interface exists (`src/server/storage/provider.ts`), but the upload route still calls `GoogleDriveStorage` directly. A second provider would not be a configuration change.

Severity: Low. The current product has one storage provider. Do not rewrite it before launch.

## 4. Submission experience

The public form is two steps: identity and research details, then dogs, one drop zone, notes, consent, and a submission id. That matches the intended researcher flow.

| Issue | Severity | Where | Why it matters | Fix | Verify |
| --- | --- | --- | --- | --- | --- |
| Placeholder consent is what researchers would accept today | Critical | `consent_versions` label `placeholder-not-for-production`, `consentBlockedInProduction` | A real submission would record unapproved wording | Supply text via `scripts/insert-consent.ts` | `GET /api/consent` shows the new label and production create is allowed only for that version |
| No browser test of hundreds of files | High | `src/components/submission-form.tsx` | The form uploads one file at a time. Behavior at institutional scale is unmeasured | Run a browser batch on a non-production host | A timed run with a stated file count, failures, and retries |

## 5. Large-scale uploads

What exists:

- Chunks are stored in `upload_chunks` before they are acknowledged (`src/server/uploads/staging.ts`).
- A failed provider session is cleared and the staged bytes are sent again.
- The browser chunk path uses a Google resumable session. The whole-file path in `uploadFromDisk` (`src/server/storage/adapters/google-drive.ts`) opens a resumable session and then sends the body in one PUT. A failure in the middle of that PUT is not resumed from the last Drive byte.
- ZIP entry count, expanded size, depth, and traversal checks exist and have automated tests.
- `queryDrive` requests `pageSize=1000` and does not follow `nextPageToken`. A folder with more than 1000 children is only partly listed.

What a 500-row test does not prove: transferring hundreds of video files, browser memory, proxy timeouts, or Drive quota.

Realistic bar before calling the portal ready for institutions:

| Test | Status |
| --- | --- |
| 500 database reservations | Passed in this audit: 953 ms, 8 MB heap delta. Not a file transfer. |
| 100 real file uploads | Not run |
| 500 real file uploads | Not run |
| 1,000 real file uploads | Not run |
| Two researchers at once | Not run |
| Interrupted browser upload | Chunk resume is implemented and unit-tested with a fake provider. Not tested in a browser against Drive |
| Multi-gigabyte video | Not run |

Do not claim the system supports thousands of videos.

## 6. Google Drive

Verified live on 15 Dec 2026, with credentials in `.env.local`, for one small synthetic submission:

- Account `petlens.app@gmail.com`.
- Parent folder name `Petlens Dataset`, child `01 - Incoming Videos`.
- Siblings `01` through `07` were listed and not renamed.
- `PL-2026-0001/{Videos,Dataset,Documents}` was created only under Incoming.
- Eight stored objects. Two `walk.mp4` files have stored names `VID-000003__walk.mp4` and `VID-000004__walk.mp4`.
- Downloaded bytes matched PostgreSQL SHA-256 and size.
- `../nope.mp4` was not stored.

| Issue | Severity | Where | Why it matters | Fix | Verify |
| --- | --- | --- | --- | --- | --- |
| `storage_objects.container_id` was null for all 8 live files | High for new files, fixed locally | `reserveUpload` and `recordChunk` in `src/server/uploads/sessions.ts` | New files link to the videos, documents, or dataset container. An independent review added the case where the folder row is inserted after reservation. `PL-2026-0001` still has eight nulls. `scripts/backfill-container-ids.ts` is dry-run unless `BACKFILL_APPLY=1`. It was not applied | Local tests. A read-only count found 8 matchable live rows and updated none |
| Single-PUT Drive upload is not byte-resumed | Medium | `uploadFromDisk` | A dropped connection during a large video can force a full resend even though Postgres still has the bytes | Use the chunked session for large files | An interrupted PUT resumes from the last confirmed offset |
| Folder listing stopped at 1000 files | Medium, fixed in code | `queryDrive` | Listings now follow `nextPageToken`, skip repeated ids and page tokens, and use the existing 429 retry. A local test simulated 1,001 files. No live Drive call was added | Keep the page loop | The pagination test returns 1,001 unique ids |
| Credential rotation not done | Critical | Google Cloud client, `.env.local` | The secret and refresh token were pasted into chat. Testing-mode tokens expire in 7 days | Follow `docs/GOOGLE_CREDENTIAL_ROTATION.md`. Do not paste the new values into chat | `scripts/live-google-check.ts` prints `petlens.app@gmail.com` and no secret |

This audit did not repeat the live upload.

## 7. Google Sheets

PostgreSQL is the source of truth. The mirror writes `SUBMISSIONS`, `DOG INVENTORY`, `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, `DOG ENTRIES`, and `ARCHIVE INVENTORY`. It refuses a tab whose header does not match, and it keeps rows whose ids are not in the database.

The live test created those six tabs and synced twice without increasing row counts. `OWNER DATA`, `DOG DATA`, `CONSENT`, and `RESPONSES` did not change. `BATCH SUBMISSIONS` was absent and was not created.

| Issue | Severity | Where | Why it matters | Fix | Verify |
| --- | --- | --- | --- | --- | --- |
| `DOG INVENTORY` has no submission id | Medium | `dogInventoryRows` in `src/server/google/sheets-mirror.ts` | Operators cannot see which submission a dog row came from without opening `DOG ENTRIES` | Add the column only with approval, because a header change makes the current sync refuse the tab | A second sync updates the same dog rows |
| Worker plus a non-empty queue writes every submission in that database | High | `syncInventoryTabs` | Starting the worker against the wrong database would mirror rows you did not intend | Inspect `jobs` first. Keep the live queue empty unless a sync is approved | `SELECT status, kind, COUNT(*) FROM jobs GROUP BY 1, 2` is empty before startup |
| Sheet file ids can be empty because `container_id` is null | High | `finalizePortalSubmission` | The submission row's Drive references omit file ids | Same fix as the container id | The `SUBMISSIONS` row for a new test contains `file:` references |

## 8. Database and worker

Schema migrations `0001` through `0013` apply in order. Consent bodies and consent records are immutable. Upload bytes live in Postgres, not on container disk. Job claims use `FOR UPDATE SKIP LOCKED`. Failed jobs requeue with backoff until `max_attempts`. Locks older than 15 minutes return to `queued`.

`npm run worker` was not started during this audit. The earlier smoke test saw an empty queue and exited on SIGINT. Both `petlens` and `petlens_google_test` still have zero jobs.

A crash after a chunk commit and before Drive finishes can be retried from `upload_chunks`. A crash during the single PUT in `uploadFromDisk` cannot resume mid-body.

Backup: `scripts/restore-drill.sh` refuses to restore onto the source name. It was used to fill `petlens_restore_drill`. It has not been used as a disaster drill of the database that holds `PL-2026-0001`.

## 9. Security and privacy

| Issue | Severity | Where | Why it matters | Fix | Verify |
| --- | --- | --- | --- | --- | --- |
| Admin ID tokens are checked with `tokeninfo`, not a local signature check | High | `emailFromGoogleToken` in `src/server/auth/admin.ts` | Google does verify the token at that endpoint, and this code checks issuer, expiry, and audience when configured. Production still depends on that HTTP call, and the audience defaults to the Drive client id, which may not be the admin sign-in client | Verify with `google-auth-library` `verifyIdToken` and `GOOGLE_ADMIN_AUDIENCE` before production admin login | A token with the wrong `aud` is rejected. A test for that already exists. A live admin login has not been tested |
| Exposed OAuth secret | Critical | Chat transcript, `.env.local` only | Anyone with the transcript can refresh Drive access until the secret is reset | Rotate in Google Cloud. Update `.env.local` locally. Do not commit it | Read-only check succeeds and the old secret fails |
| Rate limit is per process unless `PETLENS_ENV=production` | Medium | `src/server/rate-limit.ts`, migration `0012` | Two instances do not share a counter in non-production. Production uses `rate_limit_hits` and fails closed if that table errors | Apply `0012` before production | Two processes hitting the same key share one count |
| Captcha is off | Medium | `src/server/security/captcha.ts` | The public form can be scripted | Set Turnstile only after you choose it | A missing token is rejected when the provider is set, and ignored when it is not |
| Dataset download requires approval | Low, working as designed | `datasetVideoAllowed` | `petlens_dl.py` returned no files for `PL-2026-0001` because those videos are `incoming` | Leave this. Do not approve the test submission just to exercise the client | An approved fixture in a local test downloads. An unapproved video returns 404 to a dataset user |

SQL in the admin search uses bound parameters. ZIP traversal is tested. State-changing routes require a matching Origin. Admin forms send a CSRF token. PII is omitted from the default export.

## 10. Consent and permissions

Consent versions are immutable. The accepted version id, body hash, name, email, and time are stored on `consent_records`. Production create is blocked while the current version label starts with `placeholder`.

Permission status on a submission is `provided`, `unknown`, `not_provided`, or `not_applicable`. A code is required only when the status is `provided`. `not_provided` does not grant dataset access. `unknown` is the clarification state. Denied and limited are dispositions on the code row, not extra submission statuses. No real codes have been inserted. `scripts/insert-permission.ts` will not invent one.

PetLens must supply the wording file and each permission code before launch.

## 11. Hosting and deployment

No host is selected. Do not buy one from this audit.

A practical layout is two services from the existing Dockerfile plus one managed Postgres database:

- `docker build --target web -t petlens-web .` serves `node server.js`.
- `docker build --target worker -t petlens-worker .` runs `npx tsx src/server/worker.ts`.
- Postgres is outside both images. `DATABASE_URL` and `DATABASE_MIGRATE_URL` come from the host secret store.
- Videos live in Drive, so the app disk stays small. The database volume must hold `upload_chunks` for every in-progress upload.
- HTTPS terminates in front of the web process. Set `PETLENS_TRUST_PROXY=1` only behind that proxy.

Docker is not installed here, so those images were not built. Updates are a new image plus `npm run db:migrate` before traffic. Rollback is the previous image. Do not roll back a migration that has already been applied unless you restore the matching dump.

This is enough. A second queue product, a search cluster, or researcher accounts are not required for launch.

## 12. Testing matrix

| Test | Result in this audit |
| --- | --- |
| `npm test` | Re-run in this audit: 60 passed, 0 failed, about 96 seconds. Includes consent, ZIP, staging, sheet idempotency, worker recovery, and rate limit |
| Python client, 7 cases | Re-run in this audit: 7 passed, against a local HTTP server, not Google |
| Lint, typecheck, production build | Passed on the previous commit `b7b8b1d`. Not re-run as a separate production build in this audit |
| Live Drive upload | Passed once on 15 Dec 2026 for eight small files. Not repeated |
| Live Sheets sync twice | Passed once for `PL-2026-0001`. Not repeated |
| Browser upload of 100, 500, or 1,000 videos | Not run |
| Concurrent researchers | Not run |
| Worker crash during a live sync | Not run |
| Database outage during upload | Not run |
| Google rate limit | Mocked retry only |
| Restore drill | Passed into `petlens_restore_drill` only |
| Docker build | Not run |

## 13. Outstanding blockers

### You must decide or provide

1. Approved consent wording. Critical. External.
2. Real permission codes and whether each is granted, denied, or limited. Critical. External.
3. Rotate the OAuth client secret and create a new refresh token. Critical. Google Cloud. Then run the read-only check locally. Do not paste the values here.
4. Leave OAuth in Testing or approve a verification submission. Critical. External. Seven-day expiry stays until Google accepts a production consent screen.
5. Choose a host. High. Decision.
6. Set `GOOGLE_ADMIN_AUDIENCE` if admin sign-in is not the Drive client. High. Configuration.
7. Choose whether to enable Turnstile. Medium. Decision.

### Code still worth doing before launch

1. `storage_objects.container_id` is now set for new files. The eight live files were left null. Backfill them only with approval.
2. Page through Drive folder listings. Medium.
3. Resume large single-PUT uploads from the last confirmed byte. Medium.
4. Verify admin ID tokens locally. High. Needs the admin client id before it can be turned on.
5. Build both Docker targets on a machine with Docker. High. Not possible in this workspace.

### Optional

- A submission id column on `DOG INVENTORY`. Needs approval because it changes a live header.
- Browser-scale load tests on a non-production host.

## 14. Recommended order

1. You rotate credentials and confirm the read-only check. No application change.
2. Fix `container_id` locally and test it without a new live submission.
3. You supply consent text and permission codes. Insert them with the scripts.
4. You choose a host. Build both Docker targets there. Restore a dump into an empty database on that host.
5. Run a 100-file synthetic upload on that host, not against the production sheet, or with an explicit approval if it must use the real Drive.
6. Switch admin sign-in to local ID-token verification.
7. Decide Testing versus Google verification, and Turnstile, before the first real researcher.

Gemini can do steps 2 and the Docker documentation now. Steps 1, 3, 4, 6, and 7 need you. Step 5 needs your approval if it touches the live Drive or spreadsheet.

## 15. Verdict

**NOT READY FOR PRODUCTION.**

Automated tests and one small live submission are not a launch. The portal still needs your consent text, permission codes, a rotated OAuth secret, a hosting choice, a Docker build, and a fix for file records that are not tied to their Drive folder before a university should rely on it.
