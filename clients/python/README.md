# petlens_dl

Download PetLens videos with an API token. The script does not use Google credentials.

## Install

Python 3.11 or newer. No third-party packages.

```bash
export PETLENS_API_BASE=https://your-petlens-host
export PETLENS_API_TOKEN=pl_...
python3 clients/python/petlens_dl.py --out ./dataset
```

## Access

`--access dataset` is the default. It requests `review_status=approved`. A dataset user cannot receive unapproved videos even if the flag is changed.

`--access owner` omits that filter. Use it with an owner, admin, or reviewer token when you intentionally want the rows that role is allowed to list. It does not approve anything.

## Behavior

- Relative `/files/...` URLs are joined to `PETLENS_API_BASE`. Absolute URLs are used as given.
- Bytes are written in 256 KiB chunks. The whole file is not kept in memory.
- HTTP 429 and 5xx are retried. A checksum or length mismatch is not retried as success.
- An existing output file is left as it is. A second video with the same original name is saved as `<id>__<name>`.
- Progress lines go to stderr.
- `--manifest-only` writes `manifest.json` and does not download bytes.

```bash
python3 clients/python/test_petlens_dl.py
```
