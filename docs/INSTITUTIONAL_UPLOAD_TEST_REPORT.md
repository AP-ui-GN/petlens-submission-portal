# Institutional upload test report

Date: 16 Dec 2026, America/New_York.

## What was actually transferred

No video bytes were sent to Google Drive in this pass. No browser selected 100, 500, or 1,000 files. There is no Playwright project in the repository.

The 15 Dec database test reserved 1,000 video rows in 1.9 seconds with about 9 MB of heap growth. Five hundred of those rows shared the original name `walk.mp4` and still received distinct stored names. That is a reservation test. It is not an upload test.

## What the mocked upload tests show

| Case | Result |
| --- | --- |
| A dropped 256 KiB Drive chunk | The next chunk resumes from the confirmed offset. The joined bytes match the file |
| A finished video sent again | No second Drive upload session. Different bytes are rejected |
| A ZIP whose second entry fails | The archive bytes stay in Postgres. The archive status is `failed`. The retry stores the missing entry and does not upload the archive again |
| A ZIP after extraction has succeeded | The archive bytes are removed from `upload_chunks`. A later retry reads the stored archive from Drive and does not open a new archive upload |
| Two researchers reserving 25 files at the same time | Each submission keeps 25 videos |
| Folders `02` and `03` | Used only when they already exist. They are not created |

## What is still unmeasured

Upload throughput, browser memory, proxy timeouts, Drive quota, a multi-gigabyte file, and a 100-file run through the real form. Those need the disposable Drive folder and spreadsheet in `docs/OWNER_ACTION_CHECKLIST.md`. Do not point that run at `PL-2026-0001`.

`docs/SCALE_TEST_PLAN.md` separates these synthetic cases from a later Google run.
