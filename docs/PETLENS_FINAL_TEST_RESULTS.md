# PetLens final test results

Prepared: 22 Dec 2026, about 11:40 PM America/New_York.

Branch `cursor/controlled-integration-readiness-e680`, starting from `348cf27`.

## Quality gates

| Check | Result |
| --- | --- |
| `npm test` | 174 passed, 0 failed |
| `npm run lint` | passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |
| Python download client | 7 passed |
| Browser submission | passed |

The browser test submitted two `walk.mp4` files, `protocol.pdf`, and `trials.zip` on the local skip-Drive portal, then confirmed the receipt remained after refresh.

## Regression scenarios

| Scenario | Result |
| --- | --- |
| Repeated create after a lost response | Covered by existing idempotency tests |
| Researcher name preservation | Passed. Earlier submission kept `First Accepted Name` |
| Duplicate filenames | Covered by existing Drive and ZIP identity tests |
| Simultaneous upload sessions | Covered by the concurrency tests |
| Upload retry after HTTP 429 | Covered by the mocked Drive retry tests. Not re-run against live Google |
| Spreadsheet grid expansion | Covered by the sheet-grid tests. Not re-run against live Google |
| ZIP extraction failure | Passed. A corrupted archive stayed unextracted |
| ZIP nested video storage | Passed. `nested.mp4` was stored. Reusing the archive id marked the archive `failed` and stored no video |
| Finalization during upload or extraction | Covered by the finalize and archive-gate tests |
| Partial metadata updates | Passed in the metadata pipeline test |
| Unknown versus not provided | Passed in the metadata pipeline test |
| Additional researchers | Passed in the metadata pipeline test and the browser draft check |
| Technical probe recovery | Covered by the worker recovery tests. A local file is marked unsupported |
| Worker lease recovery | Covered by the lease and archive-worker tests |
| Duplicate sheet synchronization | Covered by the mocked sheet-sync tests |
| Unauthorized download and export | Covered by the dataset grant and access tests |
| Database and Drive reconciliation | Not re-run. The last live reconciliation remains the earlier disposable 1,000-video check |

## Measurements

The earlier local staging measurement remains the latest size measurement: a 32 MiB file staged in 292 ms and stored in PostgreSQL in 295 ms, with a matching hash. That is not a Google Drive timing.

No new live Google upload was run. The refresh token is expired or revoked.

## Queue counts at the end of this pass

Local `petlens` database, which holds `PL-2026-0001` and was not modified:

- `sheets.sync` queued: 3
- `video.probe` queued: 3

Disposable database `petlens_live_disposable`:

- `archive.extract` succeeded: 5
- `sheets.sync` succeeded: 14
- `sheets.sync` queued: 1
- `video.probe` succeeded: 1996
- `video.probe` failed: 9

The 9 failed probes belong to `PL-2026-0001` and were not retried.
