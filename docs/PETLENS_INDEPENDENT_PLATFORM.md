# PetLens independent platform

PetLens stores research files in S3-compatible object storage. Cloudflare R2 is the initial provider. PostgreSQL remains the source of truth for submissions, dogs, metadata, permissions, and file records.

Google Drive, Google Sheets, and Google sign-in are no longer part of the application. Existing Google accounts and files were not deleted.

## Storage

Production requires:

- `PETLENS_R2_ACCOUNT_ID`
- `PETLENS_R2_ACCESS_KEY_ID`
- `PETLENS_R2_SECRET_ACCESS_KEY`
- `PETLENS_R2_BUCKET`

The browser uploads directly to storage with short-lived signed URLs. Storage credentials stay on the server. Presigned POST is not used.

When R2 is not configured and the process is not in production, PetLens stores objects under `PETLENS_LOCAL_STORAGE_ROOT`. Production refuses local disk and does not switch providers if R2 is missing or unreachable.

See `docs/PETLENS_PRODUCTION_ARCHITECTURE.md` for the full component, upload, and recovery design.

## Quota

`PETLENS_STORAGE_QUOTA_BYTES` sets the upload ceiling. The default is 10 GiB. When the quota is reached, new uploads stop, existing files stay available, and downloads continue. PetLens does not switch to a paid provider.

## R2 free tier, checked 26 Dec 2026

Cloudflare's published R2 free tier is 10 GB-month of Standard storage, 1 million Class A operations, 10 million Class B operations, and free egress. Usage above that tier is billed. Confirm current prices before relying on them. A research video archive can exceed 10 GB quickly.

Standard storage pricing is scheduled to change on 1 Jan 2027. Cloudflare's published Standard storage rate after that change is $0.0185 per GB-month for new subscriptions. Class A operations are $4.50 per million, Class B operations are $0.36 per million, and egress is free. Do not treat the free tier as permanent. PetLens does not upgrade plans or enable paid storage automatically.

## Sign-in

Administrators sign in with email and password. Researcher and owner accounts use the same password hashing. Development can still use `PETLENS_ADMIN_DEV_LOGIN=1` outside production.

## Institutional import

The supported import is a ZIP package plus a JSON manifest with file names, sizes, and SHA-256 values. After every checksum matches, PetLens stores the files in object storage and records an institutional submission. A file that only points at an external location is not described as stored by PetLens.

## CORS

The R2 bucket must allow browser `PUT` and `GET` from the PetLens site origin, and must expose the `ETag` header.

## Portals

- `/researcher` keeps the institutional submission form.
- `/owner` is the dog-owner form with four conditional paths.
- `/data-center` lists authorized files, filters, playback, document download, CSV export, and Excel export. Administrators can share approved datasets with a researcher account.
- `/admin` remains the submission review desk. `/admin/ai` and `/admin/storage` cover classification and quota.

## Historical files

Operational records can still mention files stored by the previous provider. PetLens reports those files as historical references. It does not claim they are available in current object storage.

## AI

See `docs/PETLENS_AI_PIPELINE.md`. Analysis is asynchronous. It does not approve submissions.
