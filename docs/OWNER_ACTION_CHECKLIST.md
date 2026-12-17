# Owner action checklist

Date: 16 Dec 2026, America/New_York. Do these yourself. Do not paste secrets into chat, the repository, or a report.

The engineering that does not need you is already on `cursor/production-readiness-e680`. PR #5 is still unmerged.

## One sitting in Google Cloud

1. Rotate the OAuth client secret for the PetLens client.
2. Create a new refresh token for `petlens.app@gmail.com` and put it only in the host secret store or your local untracked `.env.local`.
3. Decide whether the consent screen stays in Testing or goes through Google verification. Testing tokens expire after seven days.
4. If admin sign-in uses a different client than Drive, set `GOOGLE_ADMIN_AUDIENCE` to that client id. The value is an audience, not a secret. Then sign in once on `/admin` with a real Google ID token.

After the new secret is stored locally, run `npx tsx scripts/live-google-check.ts`. It should print the account email and no secret.

## Wording and permissions

5. Put the approved consent text in a file and run `scripts/insert-consent.ts` with `DATABASE_MIGRATE_URL`. The script refuses a label that starts with `placeholder`. It does not delete older versions.
6. Give each real usage permission code and whether it is granted, denied, or limited. Run `scripts/insert-permission.ts` once per code. The script will not invent a code.

## Where it runs

7. Choose the host. It needs a Next.js web process, the worker process, and Postgres 16 that can hold `upload_chunks` for in-progress archives. Build both images where Docker exists, or wait for the `docker` job in `.github/workflows/ci.yml` and use those images only after that job is green:
   ```bash
   docker build --target web -t petlens-web .
   docker build --target worker -t petlens-worker .
   ```
8. Apply migrations with the worker image before traffic. See `docs/PRODUCTION_DEPLOYMENT_GUIDE.md`.

## Data you must approve before anyone runs it

9. The eight-row container backfill. Dry-run only until you say so. Then apply migration `0014` on `petlens_google_test` if it is still missing, and run `scripts/backfill-container-ids.ts` with `BACKFILL_APPLY=1` and `BACKFILL_SUBMISSION=PL-2026-0001`.
10. A disposable Drive folder and a disposable spreadsheet for the first real test. Do not use `PL-2026-0001` or the production tabs.
11. After that destination exists, approve a 100-file upload of synthetic files into it. A browser batch of 1,000 tiny files already stayed in the disposable database. Do not treat that as a live Drive test. Do not start with 1,000 live files.

## Still not a substitute for the items above

Mocked tests, the 1,000-row database reservation, and this checklist do not make the portal ready for a university.
