# Production checklist

Checked in this workspace on the current branch. Items that need the live Google account or a production host are marked not verified.

- [x] Two-step submission form still collects researcher information and files.
- [x] OAuth values are read only on the server.
- [x] Automated tests, typecheck, lint, and production build pass in this workspace.
- [x] ZIP path, size, and entry limits are covered by unit tests.
- [x] Submission folders are created only inside `01 - Incoming Videos` when that folder is found. Covered with a mocked Drive API.
- [ ] Live upload to petlens.app@gmail.com.
- [ ] Live read of `Petlens Dataset` and `01 - Incoming Videos` to confirm the real folder ids.
- [ ] Live write to `Data - PETLENS FORM` without altering `OWNER DATA`, `DOG DATA`, `CONSENT`, or `RESPONSES`.
- [ ] PostgreSQL hosting, backups, and migrations. The implemented store is local SQLite.
- [ ] HTTPS, domain, monitoring, and log shipping.
- [ ] Load test of 500 or more video files. Not run. Do not treat the portal as verified for that volume.
- [ ] Interrupted-transfer resume against a real Drive session. The chunk API records the last byte Drive confirms. That path was tested with a mocked 308 response, not a live session.
