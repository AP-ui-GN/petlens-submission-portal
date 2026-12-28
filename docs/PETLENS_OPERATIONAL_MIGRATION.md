# Operational database migration plan

The operational database `petlens` currently has migrations `0001` through `0020`. Do not apply later migrations to that database until a backup exists, the backup restore has been checked, and the change is explicitly authorized.

Migrations `0021` through `0025` are additive. They do not rewrite historical Google Drive object rows and they do not run the deferred eight-row backfill.

## Change set

| Migration | What it adds | Existing rows |
| --- | --- | --- |
| `0021_independent_platform.sql` | Administrator `password_hash`; submission kind, owner category, collection, and custody; portal accounts and sessions; organization memberships; owner submission details; upload parts; institutional connections and import records | Existing submissions default to research / incoming / petlens custody |
| `0022_ai_review_and_collections.sql` | AI review collection; organization profile fields; portal and administrator lockout columns; TOTP columns; password-reset tokens; AI analysis and review tables | Existing administrators receive `totp_enabled = false` |
| `0023_dataset_shares.sql` | `dataset_shares` for authorized researcher access | No existing share rows |
| `0024_platform_owner_bulk_thumbnails.sql` | `must_change_password`; video `thumbnail_object_key`; `bulk_downloads` | Existing administrators default to no forced password change |
| `0025_admin_mfa.sql` | Session `mfa_verified`; MFA challenge and recovery-code tables | Existing sessions default to `mfa_verified = false`. Platform-owner access still requires enrollment after this migration |

## Safety rules

1. Verify the target database name.
2. Take a custom-format dump and restore it to a disposable database.
3. Apply `0021` through `0025` on that disposable copy first.
4. Confirm submissions, dogs, organizations, users, and historical storage references are unchanged.
5. Confirm `PL-2026-0001` is unchanged.
6. Obtain explicit authorization before touching `petlens`.

Do not bootstrap `petlens.app@gmail.com` on the operational database until those migrations and the production database setup are authorized.

## After authorization

```bash
pg_dump --format=custom --file=petlens.dump "$DATABASE_MIGRATE_URL"
# restore the dump to a disposable database and re-check the records
DATABASE_MIGRATE_URL=... npm run db:migrate
```

There are no down migrations. Rollback means restoring the matching dump.
