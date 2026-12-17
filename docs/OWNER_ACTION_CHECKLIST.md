# Launch checklist

Date: 16 Dec 2026, America/New_York. PR #5 can be merged into `cursor/pr2-audit-fixes-e680` without opening production intake. It is not a launch. Do not paste secrets or the consent wording into chat.

Production create stays closed until `PETLENS_ENV=production` and both an approved consent version and at least one official permission code are in the database. A deploy that leaves `PETLENS_ENV` unset still behaves as development and will accept the placeholder. Set that variable before any public process starts.

| Step | Who | Required input | Evidence it is done |
| --- | --- | --- | --- |
| 1. Approved consent wording | PetLens | The legal text, in `consent/approved-consent.txt` | The file is present only on the machine that will insert it. `consent/CONSENT.example.txt` is not that text. |
| 2. Official permission codes | PetLens | One JSON object per code: `code`, `label`, `description`, and `disposition` of `granted`, `denied`, or `limited` | `permissions/PERMISSION.example.json` is rejected. No code is invented by the app. |
| 3. Install consent | PetLens, with `DATABASE_MIGRATE_URL` | `CONSENT_FILE` and a `CONSENT_LABEL` that does not start with `placeholder` or `example` | `npx tsx scripts/insert-consent.ts` prints an id, label, and SHA-256. `SELECT version_label, retired_at FROM consent_versions` shows the new row and leaves older rows in place. |
| 4. Install permissions | PetLens, with `DATABASE_MIGRATE_URL` | `PERMISSION_FILE` for each official code | The script prints the code and disposition. A second run says the code already exists and changes nothing. |
| 5. Rotate the OAuth client secret | PetLens | A new client secret in the host secret store | The old secret that was pasted into chat no longer works. The new value is not in git or chat. |
| 6. New refresh token | PetLens | A refresh token for `petlens.app@gmail.com` with Drive and Sheets scope | `npx tsx scripts/live-google-check.ts` prints that account and no secret. Decide whether the Google consent screen stays in Testing. Testing tokens expire after seven days. |
| 7. Host and production env | PetLens | Web process, worker process, Postgres 16, `PETLENS_ENV=production`, `DATABASE_URL`, `DATABASE_MIGRATE_URL`, `PETLENS_DATA_KEY` | Migrations applied with the migrate role before traffic. `GET /api/health/ready` reports missing names, not values. |
| 8. Disposable Drive test | PetLens authorizes the folder | A folder that is not `Petlens Dataset` and not `PL-2026-0001` | One synthetic submission stores a file id in Postgres. No second `Petlens Dataset` root appears. |
| 9. Disposable Sheets test | PetLens authorizes the spreadsheet | A spreadsheet that is not the live workbook | One row is written and a second sync does not duplicate it. `RESPONSES` is not a tab in that test, or it is left unread. |
| 10. Large-file and batch test | PetLens, on the disposable target | Files larger than the tiny browser fixtures, then a batch you approve | Record file size, count, duration, and failures. The earlier 1,000-file browser run used tiny local files and is not this test. |
| 11. Backup and restore | PetLens, on the host | A `pg_dump` from `DATABASE_MIGRATE_URL` restored into a new database name | The restore script refuses to overwrite the source. A restored submission id and its Drive file id still match. |
| 12. Production-gate check | PetLens, against the production database before launch | `PETLENS_ENV=production` | Create with the placeholder returns 400 and does not say the submission was saved. Create succeeds only after steps 3 and 4. A video with no permission code does not download as granted. |
| 13. Launch authorization | PetLens | An explicit decision to take institutional submissions | Written confirmation after steps 1–12. Merging PR #5 is not that decision. |

Merge order, if you merge: PR #5 into `cursor/pr2-audit-fixes-e680`, then PR #3 into `cursor/phase-1-foundation-e680`, then PR #2 into `main`. PR #5 does not land on `main` by itself. Do not deploy from that merge.
