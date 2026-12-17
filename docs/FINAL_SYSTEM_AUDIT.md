# Final system audit

Date: 16 Dec 2026, America/New_York. Branch `cursor/production-readiness-e680`. HEAD at the time of this writing is the commit that adds a real video probe and an honest receipt screen. PR #5 is open and unmerged. PR #2 and PR #3 are open beneath it. PR #1 is merged. `main` is behind this work.

## What the code actually does

PostgreSQL is the system of record. Google Drive stores original bytes when credentials are present. Google Sheets is a mirror. The researcher form collects name, email, organization, field of research, optional study details, required notes, consent, and files. Videos upload in chunks. ZIP files stay distinct from extracted entries. Approval and the Drive move are separate (`review_status` and `organization_status`).

## Confirmed defects fixed in this pass

- `video.probe` previously marked technical metadata succeeded after writing an empty text file and a note that a real probe would happen later. It now runs `ffprobe` on a real file, stores width, height, duration, frame rate, and codec, and records `failed` when the file cannot be inspected. A completed video queues that job in the same transaction as the file record.
- `archive.extract` previously set an archive to `extracted` whenever a storage row existed. It now leaves the archive status alone unless extraction has already finished, and the job fails otherwise.
- `storage.reconcile` previously stamped `last_verified_at` without asking Drive. It now requires Drive to return the same file id and a non-trashed file.
- The receipt said files were saved in Drive whenever the spreadsheet sync was pending, including local runs that never touched Drive. It now states whether Drive stored a file, whether the sheet write is pending, the counts, and that the submission has not been reviewed.

## Confirmed state that was already in place

- Identical filenames get separate `VID-` or `DOC-` ids. Stored names are `{public id}__{original name}`.
- Chunks are acknowledged only after the durable chunk row exists. A completed file is not uploaded to Drive a second time.
- ZIP bytes stay until every extracted entry is stored. Extracted files record `source_archive_id`.
- Missing `01`, `02`, or `03` folders do not cause a new `Petlens Dataset` root.
- `RESPONSES` is not written. Observed workbook tabs update only when the header matches.
- Production create refuses the placeholder consent label.
- Upload chunks are capped at 2 MiB before they are read. The browser sends a slice, not the whole video, in each request.

## What this pass did not prove

Live Drive upload, live folder moves, and live spreadsheet writes were not run. The eight-row container backfill was dry-run only (`updated: 0`). Multi-gigabyte videos were not uploaded. Consent wording is still the placeholder.
