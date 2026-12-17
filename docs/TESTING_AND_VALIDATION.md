# Testing and validation

## Automated

```bash
npm test
npm run lint
npx tsc --noEmit
npm run build
python3 clients/python/test_petlens_dl.py
```

`npm test` uses `petlens_test` and a mocked Google client. It includes a 500-row reservation. It does not upload to Drive.

## Read-only Google

Requires `.env.local` with the five Google names. This prints account and folder names, not secrets.

```bash
npx tsx scripts/live-google-check.ts
```

## Live writes

The 15 Dec 2026 synthetic submission `PL-2026-0001` is the live write that was approved. Do not create another live submission unless you approve it. Do not point `npm run worker` at a database whose rows you do not want copied onto the six reporting tabs.

## Scale that was actually run

500 video reservations in one submission: 875 ms and a 7 MB heap delta in the last full suite, in `tests/scale/batch.test.ts`. Multi-gigabyte uploads, browser batches, and thousands of files were not run.

## Restore drill

`scripts/restore-drill.sh` dumps a source database and restores it into a different database name. On 15 Dec 2026 it restored `petlens_test` into `petlens_restore_drill` and then applied `0013_permission_disposition.sql`. It refuses to restore a database over itself. It was not run against the live application database.

## Python client

`clients/python/test_petlens_dl.py` covers an approved download, an owner listing with two files of the same name, a refused overwrite, a checksum mismatch, an unauthorized response, a retried 503, and a short body. It uses a local HTTP server, not Google.
