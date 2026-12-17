# Dataset folder structure

| Folder | Purpose in the current code | Who writes | Permanent? |
| --- | --- | --- | --- |
| `Petlens Dataset` | Existing root. Looked up, never created | Nobody in this app | Permanent |
| `01 - Incoming Videos` | Parent of each `PL-…` submission folder | Upload, after the parent is found | Permanent parent. Submission folders are created |
| `PL-…/Videos` | Incoming videos for that submission | Upload | Stays until an approved or rejected video is moved |
| `PL-…/Documents` | PDFs and other supported documents | Upload | Not moved by the approval job |
| `PL-…/Dataset` | The original ZIP, not its extracted files | Upload | Kept as its own archive record |
| `02 - Approved Videos` | Destination of a successful approve move | `drive.organize` only if the folder exists | Permanent |
| `03 - Rejected Videos` | Destination of a successful reject move | `drive.organize` only if the folder exists | Permanent |
| `04` and later numbered folders | Not used by this code | Nobody in this app | Unchanged |

Videos, documents, and archives must not share a folder. Extracted files are classified again and stored as videos or documents. The ZIP is not counted as a video.

Proposed folders `05` through `09` were not created and are not looked up. Adding them requires a live listing and your approval.
