# Google Sheets schema

PostgreSQL is authoritative. This pass did not write to the live workbook.

| Tab | Writer | Match key | Protection |
| --- | --- | --- | --- |
| `SUBMISSIONS` | Managed mirror | `ID` = `PL-…` | Header must match or the write stops |
| `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, `DOG INVENTORY`, `DOG ENTRIES`, `ARCHIVE INVENTORY` | Managed mirror | Column A | Portal rows are replaced. Other ids are kept |
| `OWNER DATA` | Observed sync | `Owner ID` | Exact header from the 16 Dec 2026 read. Foreign rows kept |
| `DOG DATA` | Observed sync | `Dog ID` | Exact header required. Blank health cells stay blank |
| `CONSENT` | Observed sync | `Submission ID` | Permission cells get the stored status, including `not_provided` |
| `RESPONSES` | Never | — | Original form export. Read-only |
| `BATCH SUBMISSIONS` | Created only if missing on a future sync | `Submission ID` | That sync was not run live |

A header mismatch stops that tab and does not clear it. A failed sync leaves the submission finalized and queues `sheets.sync`.

The receipt tells the researcher when the spreadsheet update is still pending. It does not say the row was written unless the sync succeeded.
