# Final integration status

Date: 16 Dec 2026, America/New_York. Nothing in this pass called the live Drive or Sheets APIs.

| Integration | What the code does | What was tested | Live? |
| --- | --- | --- | --- |
| Drive upload | Resumable chunks, page tokens, no second session for a finished non-ZIP file | Mocked | No |
| Drive folders | Looks up `Petlens Dataset` and `01 - Incoming Videos`. Does not create a replacement root | Mocked, including the missing-folder stop | No |
| Drive approval move | Moves the same file id into existing `02 - Approved Videos` or `03 - Rejected Videos` | Mocked. A missing folder creates nothing | No |
| ZIP retry | Keeps archive bytes until extraction succeeds, then can download the stored archive | Mocked | No |
| Sheets mirror | Rewrites `SUBMISSIONS`, `VIDEO INVENTORY`, `DOCUMENT INVENTORY`, `DOG INVENTORY`, `DOG ENTRIES`, and `ARCHIVE INVENTORY` by id | Mocked. A foreign header stops that tab | No |
| Workbook tabs | `OWNER DATA`, `DOG DATA`, and `CONSENT` update only when the header matches the 16 Dec read. Other rows are kept. `RESPONSES` is never written. `BATCH SUBMISSIONS` is created with a portal header because that tab was absent | Mocked. Not run on the live spreadsheet | No |
| OAuth | Refresh token from the environment. Account must be `petlens.app@gmail.com` before a mirror | Mocked account check | No new live check |
| Admin Google sign-in | Local RS256 verification | Locally signed tokens | No |
| `PL-2026-0001` | Eight files still have null `container_id` | Read-only count returned 8 | Not modified |

A feature is not live until an authorized call against the disposable Drive folder and spreadsheet succeeds. That call has not been made.
