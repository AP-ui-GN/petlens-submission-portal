# Dataset export

Admin CSV and JSON export is `GET /api/admin/exports`. It requires an admin session and the export role. PII is included only when `pii=1` and the role allows it.

`approved=1` limits the export to `review_status = approved`. The default admin export still includes incoming and rejected rows so a reviewer can see them. It does not download video bytes.

The dataset API used by `petlens_dl.py` already returns only approved videos whose permission allows dataset access. Rejected videos are not in that download. There is no public link to a Drive file.

Exports are a page of at most 500 rows, with a cursor. They are not a ZIP of the original files. A packaged original-file export is not implemented.
