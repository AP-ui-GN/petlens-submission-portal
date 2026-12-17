# Remaining production blockers

The current list is `docs/REMAINING_EXTERNAL_REQUIREMENTS.md` (16 Dec 2026). Several items below are out of date, including the claim that approval does not move Drive files. That move exists and is covered by mocked tests. It has not been run on the live account.

Date: 15 Dec 2026, America/New_York. Ordered by how completely they block a real research organization.

## Critical

1. **Consent text is still a placeholder.** Production create stays blocked until approved wording is installed with `scripts/insert-consent.ts`. Do not paste the wording into chat if it is not ready to commit. The script refuses a `placeholder` label.
2. **No real usage permission codes.** `scripts/insert-permission.ts` will not invent them. Each code needs a granted, denied, or limited disposition.
3. **The OAuth client secret and refresh token that were pasted into chat have not been rotated.** Create a new refresh token for `petlens.app@gmail.com` and store it in the host secret store. Do not paste the new values into the repository or into chat.
4. **The Google consent screen is still in Testing.** The refresh token expires after seven days until you submit the app for verification or accept that limit.

## High

5. **No host has been chosen and neither Docker image has been built.** `docker` is not installed in this workspace. On a machine with Docker, run:
   ```bash
   docker build --target web -t petlens-web .
   docker build --target worker -t petlens-worker .
   ```
   Then run the migrate command from the worker image before serving traffic. See `docs/PRODUCTION_DEPLOYMENT_GUIDE.md`.
6. **No live upload larger than the eight small files in `PL-2026-0001` has been repeated, and no 100, 500, or 1,000 file browser upload has been run.** The automated 1,000-row test only inserts database rows.
7. **Admin sign-in has not been exercised with a real Google ID token.** Set `GOOGLE_ADMIN_AUDIENCE` if that token is not minted by the Drive OAuth client.
8. **`PL-2026-0001` still has eight files with a null `container_id`.** The dry-run plan is in `docs/FINAL_PRODUCTION_AUDIT.md`. Do not set `BACKFILL_APPLY=1` until you approve it. `petlens_google_test` also does not have migrations `0012` through `0014`. Applying `0014` does not change those eight rows. This pass did not apply it.
9. **Approval does not move Drive files.** A review decision is stored in Postgres. The app does not move a file from `01 - Incoming Videos` into `02 - Approved Videos`, `03 - Rejected Videos`, or `04 - Dataset Information`. Those folders must already exist. The app does not create a new `Petlens Dataset` root.

## Medium

10. **Turnstile is off.** Leave `PETLENS_CAPTCHA_PROVIDER` unset until you choose it.
11. **A retried ZIP does not re-extract entries after the archive itself has been stored.** The archive bytes are removed from `upload_chunks` once that file is stored. A single video or document retry returns the existing Drive file and does not upload it again.
12. **`DOG INVENTORY` has no submission id column.** Adding one changes a live header and would make the current sync refuse that tab. It needs a separate approval.
13. **`npm audit` reports one low esbuild advisory** about the development server on Windows. It is not a production runtime finding. No high or critical advisory was reported.

## Not a blocker by itself

The sheet sync lock, the 1,000-row sheet filter, disk upload resume, duplicate file keys, and the completed-file retry for a single video or document were fixed in this pass and covered by tests. They do not remove the items above.
