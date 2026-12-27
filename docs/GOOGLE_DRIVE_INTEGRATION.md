# Google Drive integration

Superseded. PetLens no longer uses Google Drive at runtime. Current storage setup is in `docs/PETLENS_R2_SETUP.md`.

Account the code expects: `petlens.app@gmail.com`. The app looks up `Petlens Dataset` and does not create it.

| Destination | Status in code | Live verification in this pass |
| --- | --- | --- |
| `01 - Incoming Videos` / `PL-…/Videos` | Uploads go here when the parent folder is found | Mocked. Not repeated against the live folder |
| `PL-…/Documents` | Documents and PDFs | Mocked |
| `PL-…/Dataset` | Original ZIP only | Mocked |
| `02 - Approved Videos` | Move after approval, only if the folder exists | Mocked |
| `03 - Rejected Videos` | Move after rejection, only if the folder exists | Mocked |
| `04 - Dataset Information` | Not written by the app | Not changed |

A review decision is stored even when the move fails. `organization_status` stays `failed` until Drive confirms the move. The file id is kept.

Technical metadata: after a video is stored, a `video.probe` job downloads that Drive file to a temp directory, runs `ffprobe`, and deletes the temp file. The original Drive file is not rewritten. If the file id is `local-…` or Drive is not connected, the job records `failed` and does not claim success. This download path was not executed against the live account.

`storage.reconcile` now asks Drive for the file id before setting `last_verified_at`. That call was not made against the live account.

No new production folders were created.
