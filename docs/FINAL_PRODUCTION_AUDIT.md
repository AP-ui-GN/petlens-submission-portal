# Final production audit

Date: 15 Dec 2026, America/New_York. Branch `cursor/production-readiness-e680`. PR #5 is open and unmerged. This pass did not deploy, did not write to Drive or Sheets, and did not change `PL-2026-0001`.

## 1. Verdict

**NOT READY FOR PRODUCTION.**

New files can be linked to the right submission folder, Drive listings follow page tokens, and admin ID tokens are checked locally. The portal still needs approved consent text, real permission codes, a rotated OAuth secret, a hosting choice, and a Docker build on a machine that has Docker. One eight-file live submission is not an institutional launch.

## 2. Verified in this pass

| Item | Result |
| --- | --- |
| Container link for new files | `reserveUpload` sets `container_id` after the upload session exists. Videos use `videos`, documents use `documents`, ZIP archives use `dataset`. `recordChunk` fills the link if it is still null, including when the folder row is inserted after the reservation. A completed retry does not create a second row. A failed upload has no Drive file id. Migration `0014` rejects a container from another submission. It does not rewrite existing rows |
| Submission mirror | The mirror reads `provider_object_id` through `storage_objects.container_id`. The regression test covers two files named `walk.mp4`, a document, a ZIP, a failure, a retry, and that query |
| Drive pagination | `queryDrive` follows `nextPageToken`, drops duplicate file ids, stops on a repeated page token, and refuses a listing that still has a page token after 20 pages. HTTP 429 and 5xx still use the existing retry. No live Drive call was added |
| Historical backfill | Dry run only. 8 matches, 0 problems, 0 rows with a container already set, 0 updated. See section 4 |
| `npm test` | 70 passed, 0 failed |
| Python client | 7 passed, against a local HTTP server |
| Lint, typecheck, `npm run build` | Passed |
| Docker | `docker` is not installed here. Neither image was built |

The live submission from earlier on 15 Dec 2026 remains `PL-2026-0001` in `petlens_google_test`. Its eight `container_id` values are still null.

## 3. Review findings

No defect turned up in the new-file container link. The trigger checks that some upload session for that storage object belongs to the container's submission. It does not also check the folder kind. The application and the backfill script do that check. A folder listing that exceeds 20 pages now fails instead of stopping at 1,000 names.

`petlens_google_test` has migrations only through `0011`. The unit-test database has `0014`. The backfill script refuses to apply until `reject_cross_submission_container` exists, so it will not update that database until `0014` is applied there. Applying `0014` adds an index and a trigger. It does not set `container_id`. This pass did not apply it.

`uploadFromDisk` still sends a finished file in one PUT. A dropped connection during that PUT is not resumed from the last Drive byte. Chunk uploads restage from Postgres. That remains a medium gap for a very large single file.

## 4. Historical backfill preview

Database: `petlens_google_test`. Submission `PL-2026-0001`, internal submission id 1. Every stored file has one upload session and exactly one candidate container. No non-null `container_id` would be overwritten, because the update requires `container_id IS NULL` and the apply path rolls back unless the row count matches this preview.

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

`scripts/backfill-container-ids.ts` prints this plan and updates nothing unless both `BACKFILL_APPLY=1` and `BACKFILL_SUBMISSION=PL-2026-0001` are set. It runs in one transaction, locks the rows, and rolls back if the count changes or migration `0014` is missing. It was not applied.

Rollback, only after an approved apply, and only while those pairs are unchanged:

```sql
BEGIN;
UPDATE storage_objects
SET container_id = NULL
WHERE (id, container_id) IN ((1, 2), (2, 2), (3, 2), (4, 2), (5, 4), (6, 3), (7, 2), (8, 4));
-- expect 8 rows
COMMIT;
```

Wait for explicit approval before either applying migration `0014` on `petlens_google_test` or setting `BACKFILL_APPLY`.

## 5. Security

Completed in this pass:

- Admin ID tokens are verified with `jose` against `https://www.googleapis.com/oauth2/v3/certs`. RS256 only. Issuer must be `accounts.google.com` or `https://accounts.google.com`. Expiry is required. `email_verified` must be true. Audience must match `GOOGLE_ADMIN_AUDIENCE` or `GOOGLE_OAUTH_CLIENT_ID`. Production refuses to start a Google sign-in when both are empty. Tests use a local key. They do not call Google.
- Sessions are found by the SHA-256 primary key and ignored after `expires_at`. Sign-out sets `expires_at` to now. The session and CSRF cookies are `HttpOnly`. In production they are also `Secure`.
- Admin sign-in allows 20 attempts a minute for each client address. Uploads and submission creates were already limited. Magic-byte checks and size limits remain.
- API tokens are looked up by their stored prefix, then compared with a timing-safe hash.
- Logs redact database URLs, `GOCSPX-` values, bearer tokens, and refresh-token prefixes. Migration failures go through that logger.

Still open:

| Issue | Severity | What is left |
| --- | --- | --- |
| OAuth client secret and refresh token were pasted into chat | Critical | Rotate them in Google Cloud. Update the local secret store. Do not paste the new values here |
| Consent screen remains in Testing | Critical | The refresh token expires in seven days until you choose verification or accept that limit |
| Admin audience may be the Drive client | High | Set `GOOGLE_ADMIN_AUDIENCE` if admin sign-in uses a different OAuth client. A live login has not been tested |
| Captcha is off | Medium | Set Turnstile only after you choose it |
| Trusted proxy | Medium | Set `PETLENS_TRUST_PROXY=1` only when the proxy overwrites `X-Forwarded-For` and `X-Forwarded-Host` |
| No separate metrics product | Low | Use the health URLs and the JSON logs. Do not add a monitoring service for launch |

## 6. Deployment

`docs/PRODUCTION_DEPLOYMENT_GUIDE.md` covers the web image, the worker image, Postgres, environment variables, Google OAuth, HTTPS, disk and database storage, migrations, backup and restore, deploy and rollback, and health checks.

The worker image can run `npx tsx src/server/db/migrate.ts`. The web image cannot. `.dockerignore` excludes `.env` and `.env.local` from the build context. Docker was not run here because the `docker` command is not installed.

## 7. Testing

| Test | Result |
| --- | --- |
| `npm test` | 70 passed, 0 failed, about 118 seconds |
| Python client | 7 passed |
| Lint, typecheck, production build | Passed |
| Live Drive and Sheets | Not repeated. `PL-2026-0001` was not modified |
| 100, 500, or 1,000 real video uploads | Not run. The 500-row test inserts database rows only |
| Docker build | Not run |

`docs/SCALE_TEST_PLAN.md` separates those synthetic cases from a later Google run. The Google run needs a disposable folder and spreadsheet and your approval. It must not reuse `PL-2026-0001`.

## 8. External checklist

These are yours. Do not paste secrets into the repository or into chat.

1. Approved consent wording. Then `scripts/insert-consent.ts` can install it. The script refuses a `placeholder` label.
2. Real usage permission codes, and whether each is granted, denied, or limited. `scripts/insert-permission.ts` will not invent one.
3. Rotate the OAuth client secret in Google Cloud.
4. Create a new refresh token for `petlens.app@gmail.com` and store it locally.
5. Decide whether the OAuth consent screen stays in Testing or goes through Google verification.
6. Choose a production host.
7. Build both Docker targets on a machine with Docker: `docker build --target web` and `docker build --target worker`.
8. Decide whether to enable Turnstile. Leave it unset until then.
9. Set `GOOGLE_ADMIN_AUDIENCE` if the admin ID token is not minted by the Drive OAuth client.

## 9. Next actions

1. You rotate the OAuth secret and refresh token, then run `scripts/live-google-check.ts` locally. That check should print the account email and no secret.
2. You approve or decline the eight-row backfill. If you approve it, apply migrations through `0014` on `petlens_google_test` first, then run the script with `BACKFILL_APPLY=1` and `BACKFILL_SUBMISSION=PL-2026-0001`.
3. You supply consent text and permission codes.
4. You choose a host and build both images there.
5. Run the synthetic scale cases, then a Google scale test only against a disposable folder and sheet.

## 10. Verdict

**NOT READY FOR PRODUCTION.**
