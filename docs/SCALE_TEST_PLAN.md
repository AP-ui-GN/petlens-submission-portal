# Scale test plan

This plan is for a non-production host. It does not authorize a write to the live `Data - PETLENS FORM` spreadsheet or to the Drive folder that holds `PL-2026-0001`.

Two kinds of test are listed. Do not treat a synthetic result as a Google result.

## Synthetic tests

These use the automated suite or a local Postgres database. They do not call Google.

| Case | How | What it proves |
| --- | --- | --- |
| 100, 500, and 1,000 video rows | `tests/scale/batch.test.ts` reserves 500 rows today. Repeat the same helper at 100 and 1,000 against a disposable database | The database can store that many file rows for one submission. It does not move video bytes |
| Several researchers at once | Start two submissions with different emails and upload sessions in parallel against the test database | Reservations do not merge the two submissions |
| Interrupted upload | The staging tests stop before a chunk is acknowledged and then resume | Postgres still has the bytes and the client continues from the confirmed offset |
| Worker restart | Run `npm run worker` against an empty disposable queue, send SIGTERM, and confirm `worker.stop` | The process leaves the queue. A job left `running` is reclaimed after 15 minutes |
| Database interruption | Stop Postgres during a chunk request against the test database, then start it and retry the same offset | The client gets an error and the retry does not create a second file row |
| Drive listing over 1,000 names | `tests/drive/pagination.test.ts` | Page tokens, duplicate ids, a 429 retry, and a stop after 20 pages. No live Drive call |
| Google rate limit | The same pagination test returns one HTTP 429, then a page | The client retries. It does not prove Google's quota |

Run the synthetic set with:

```bash
npm test
python3 clients/python/test_petlens_dl.py
```

The Python cases use a local HTTP server, not Google.

## Real Google tests

Run these only after you approve a disposable Drive folder and a disposable spreadsheet. Do not use `PL-2026-0001` or the production tabs.

Use small generated files first, then larger ones. Label every submission so it can be found and left in place. Do not delete existing folders.

| Case | Suggested shape | Stop if |
| --- | --- | --- |
| 100 videos | One submission, 100 distinct files, a few megabytes each | A file is stored twice, a file id is missing from the submission mirror, or a protected tab changes |
| 500 videos | A second submission, after the 100-file run is understood | The worker queue grows while the web process is still uploading, or Sheets row counts drift |
| 1,000 videos | A third submission | Drive listing, the mirror, or the browser tab fails. Record the first failing count. Do not keep going to force a pass |
| Simultaneous researchers | Two browsers, two submissions, overlapping uploads | One submission lists the other submission's file ids |
| Large video | One file near the configured max, uploaded over the chunk path, then interrupted and resumed | The final SHA-256 does not match, or the upload starts over at byte 0 after a confirmed range |
| ZIP archive | One archive with nested supported files, under the entry and byte caps | An entry is stored outside the submission folder, or a rejected entry is marked stored |
| Worker restart during sync | Stop the worker during a mirror job on the disposable sheet and start it again | A second set of rows appears for the same submission |
| Database interruption | Stop Postgres only on the disposable database during one chunk | The live database is never the target |
| Google 429 | Watch the worker and web logs during the 500-file run | The process keeps retrying without a bound, or it marks a file stored without a Drive id |

Record the clock time in America/New_York, the submission id, the file count, the failure count, and whether the second mirror sync changed the row count.

## What is already known

On 15 Dec 2026 a synthetic eight-file submission, `PL-2026-0001`, was stored under `01 - Incoming Videos` and mirrored once, then synced again without duplicate rows. That does not stand in for the table above. The 500-row automated test inserts database rows. It does not upload 500 videos.
