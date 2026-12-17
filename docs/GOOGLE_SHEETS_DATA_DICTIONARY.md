# Google Sheets data dictionary

PostgreSQL is authoritative. The sheet is a mirror. This pass did not write to the live workbook.

| Tab | Key | What the code does |
| --- | --- | --- |
| `SUBMISSIONS` | `ID` = `PL-…` | Managed reporting tab. Header must match or the write stops |
| `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, `DOG INVENTORY`, `DOG ENTRIES`, `ARCHIVE INVENTORY` | Column A | Replaced for portal rows. Other rows with a different id are kept |
| `OWNER DATA` | `Owner ID` | Updated only when the header is exactly `Owner ID`, `Full Name`, `Email`, `Submission Date`. Portal rows use the submission id. Other owner rows are kept |
| `DOG DATA` | `Dog ID` | Updated only when the header matches the 16 Dec 2026 read. Empty health and injury cells are left blank |
| `CONSENT` | `Submission ID` | One row per submission. Permission cells receive the stored status, including `not_provided`. They are not marked granted |
| `RESPONSES` | None used | Original form export. Never written |
| `BATCH SUBMISSIONS` | `Submission ID` | The tab was absent. The next sync would create it. That sync was not run live |

A header that does not match stops that tab and does not clear it. Failed sync jobs can be retried by the worker.
