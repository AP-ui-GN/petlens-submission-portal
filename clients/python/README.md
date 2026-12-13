# petlens_dl

Download approved PetLens videos with a PetLens API token. The script does not use Google credentials.

## Install

Python 3.11 or newer. No third-party packages.

```bash
export PETLENS_API_BASE=https://your-petlens-host
export PETLENS_API_TOKEN=pl_...
python3 clients/python/petlens_dl.py --out ./dataset
```

`--manifest-only` writes `manifest.json` and does not download bytes.

The client joins a relative `/files/...` URL to `PETLENS_API_BASE`, retries HTTP 429 and 5xx, and rejects a file whose bytes do not match the SHA-256 from the API. A missing checksum is reported in the manifest and is not treated as a match.

Revoked tokens and grants fail on the next request. The portal checks them when the file is requested, not only when the manifest was created.
