# PetLens Cloudflare R2 setup

Names only. Never paste access keys into chat, tickets, screenshots, or git.

Cloudflare R2 is the production object store. Google Drive is not part of the runtime.

Official references:

- https://developers.cloudflare.com/r2/
- https://developers.cloudflare.com/r2/api/s3/api/
- https://developers.cloudflare.com/r2/api/s3/presigned-urls/
- https://developers.cloudflare.com/r2/objects/upload-objects/
- https://developers.cloudflare.com/r2/buckets/cors/

## Required names

Set these on both the web process and the worker:

- `PETLENS_R2_ACCOUNT_ID`
- `PETLENS_R2_ACCESS_KEY_ID`
- `PETLENS_R2_SECRET_ACCESS_KEY`
- `PETLENS_R2_BUCKET`

Optional:

- `PETLENS_S3_ENDPOINT` defaults to `https://<account>.r2.cloudflarestorage.com`
- `PETLENS_S3_REGION` defaults to `auto`
- `PETLENS_STORAGE_QUOTA_BYTES` defaults to 10 GiB
- `PETLENS_MULTIPART_PART_SIZE_BYTES` defaults to 8 MiB
- `PETLENS_MAX_CONCURRENT_UPLOADS` defaults to 2

Use a bucket-scoped R2 API token with Object Read and Object Write on the intended bucket. Do not use an account-wide admin token when a bucket token is enough.

## Where to store the values

Codespaces: repository Settings → Secrets and variables → Codespaces. Add the four required names. Restart the Codespace after saving. Do not put the values in `.env.example` or in chat.

Production host: use that host's encrypted environment-variable or secret manager. Give the web service and the worker the same four values.

This workspace currently has none of those names set. Codespaces and Actions secret lists could not be read from this environment. Live R2 operations cannot be claimed until the four names are present and the connection test succeeds.

Create a private bucket. Do not enable public access. Create a bucket-scoped API token with Object Read and Object Write, including multipart upload. Store the four values in the Codespaces or host secret manager. Restart the environment after saving Codespaces secrets.

Exact activation steps, after a Cloudflare account exists:

1. Cloudflare dashboard → R2 → Create bucket. Leave public access off.
2. R2 → Manage R2 API tokens → Create API token. Permission: Object Read & Write. Scope: the one intended bucket.
3. Copy the account id, access key, secret, and bucket name into the secret manager. Do not paste them into chat or git.
4. Set the same four names on the web process and the worker.
5. After `PETLENS_PUBLIC_URL` is the approved HTTPS origin, run `npm run r2:cors -- /tmp/petlens-r2-cors.json` and apply that file to the bucket. Keep `docs/r2-cors.example.json` as the placeholder until then.
6. Run `npm run storage:probe` and `npx tsx scripts/storage-probe.ts --worker`. Both must return `operational`.

## Bucket CORS

Direct browser uploads need CORS on the private bucket. Replace the placeholder origin with the real PetLens origin. Do not use `*` for authenticated research data.

Example policy: `docs/r2-cors.example.json`

Required:

- Origins: the production HTTPS origin, plus `http://localhost:3000` only while developing
- Methods: `PUT`, `GET`, `HEAD`
- Request headers: `Content-Type`, `Content-Length`, `Range`
- Exposed headers: `ETag`, `Content-Range`, `Accept-Ranges`

Apply it in the Cloudflare dashboard under the bucket CORS policy, or with Wrangler after you have authorized Cloudflare credentials:

```bash
npx wrangler r2 bucket cors set "$PETLENS_R2_BUCKET" --file docs/r2-cors.example.json
```

Expired presigned URLs return 403. R2 does not attach CORS headers to that error, so the browser cannot read the body. PetLens issues 15-minute upload URLs.

## Connection test

A successful result requires a live write, read, verify, and delete. Environment variables alone are not enough.

Administrator page: `/admin/storage` → Run storage connection test.

Command line, from the web environment:

```bash
npm run storage:probe
```

Command line, from the worker environment:

```bash
npx tsx scripts/storage-probe.ts --worker
```

The probe writes only under `connectivity-tests/`. It never uses submission object keys.

Possible results: `not-configured`, `authentication-failure`, `bucket-inaccessible`, `write-failure`, `read-failure`, `verification-failure`, `delete-failure`, `unreachable`, `operational`.

Do not declare storage operational until both the web process and the worker have completed this test against the same bucket.

## Cost controls

Cloudflare R2 Standard storage includes 10 GB-month, 1 million Class A operations, and 10 million Class B operations each month on the free tier. Egress is free. PetLens defaults `PETLENS_STORAGE_QUOTA_BYTES` to 10 GiB and returns HTTP 507 when that quota is reached. Do not raise the quota or enable a paid plan without authorization.

Standard storage pricing is scheduled to change on 1 January 2027. Confirm the current Cloudflare pricing page before launch.

## Production safety

- Production refuses to start without the four R2 names.
- Production never falls back to local disk.
- Development may use local disk when R2 is not configured.
- Missing R2 settings block new production uploads.
