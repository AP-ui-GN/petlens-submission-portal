#!/usr/bin/env python3
"""Download approved PetLens videos through the PetLens API.

Set PETLENS_API_BASE and PETLENS_API_TOKEN. Google credentials are never read or sent.
The client joins relative /files URLs to PETLENS_API_BASE, retries transient failures,
and checks SHA-256 when the API provides one.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


def request_bytes(base: str, token: str, path: str, method: str = "GET", body: dict | None = None, attempts: int = 3) -> tuple[int, bytes]:
    data = None if body is None else json.dumps(body).encode()
    url = path if path.startswith("http://") or path.startswith("https://") else base.rstrip("/") + path
    last_error: Exception | None = None
    for attempt in range(attempts):
        req = urllib.request.Request(
            url,
            data=data,
            method=method,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as error:
            if error.code < 500 and error.code != 429:
                raise
            last_error = error
        except urllib.error.URLError as error:
            last_error = error
        time.sleep(0.2 * (attempt + 1))
    if last_error:
        raise last_error
    raise RuntimeError("The request failed.")


def request_json(base: str, token: str, path: str, method: str = "GET", body: dict | None = None) -> dict:
    _status, raw = request_bytes(base, token, path, method, body)
    return json.loads(raw.decode()) if raw else {}


def verify_sha256(payload: bytes, expected: str | None) -> None:
    if not expected:
        return
    actual = hashlib.sha256(payload).hexdigest()
    if actual != expected:
        raise RuntimeError(f"SHA-256 mismatch: expected {expected}, got {actual}")


def download_file(base: str, token: str, item: dict, directory: str) -> str:
    download = request_json(base, token, f"/api/v1/videos/{item['id']}/download")
    url = download.get("url") or ""
    _status, payload = request_bytes(base, token, url)
    verify_sha256(payload, item.get("sha256") or download.get("sha256"))
    name = os.path.basename(item.get("original_filename") or f"{item['id']}.bin")
    destination = os.path.join(directory, name)
    with open(destination, "wb") as handle:
        handle.write(payload)
    return destination


def main() -> int:
    parser = argparse.ArgumentParser(description="Download a filtered PetLens video set")
    parser.add_argument("--breed", default="")
    parser.add_argument("--gait-type", default="")
    parser.add_argument("--out", default=".")
    parser.add_argument("--manifest-only", action="store_true")
    args = parser.parse_args()
    base = os.environ.get("PETLENS_API_BASE", "")
    token = os.environ.get("PETLENS_API_TOKEN", "")
    if not base or not token:
        print("Set PETLENS_API_BASE and PETLENS_API_TOKEN.", file=sys.stderr)
        return 2
    query = urllib.parse.urlencode({key: value for key, value in {"breed": args.breed, "gait_type": args.gait_type, "review_status": "approved"}.items() if value})
    listing = request_json(base, token, f"/api/v1/videos?{query}")
    os.makedirs(args.out, exist_ok=True)
    files = []
    for row in listing.get("data", []):
        download = request_json(base, token, f"/api/v1/videos/{row['id']}/download")
        entry = {
            "id": row["id"],
            "sha256": row.get("sha256") or download.get("sha256"),
            "url": download.get("url"),
            "expires_at": download.get("expires_at"),
            "original_filename": row.get("original_filename"),
        }
        if not args.manifest_only and entry["url"]:
            entry["path"] = download_file(base, token, entry, args.out)
        files.append(entry)
    manifest_path = os.path.join(args.out, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as handle:
        json.dump({"files": files}, handle, indent=2)
        handle.write("\n")
    print(manifest_path)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except urllib.error.HTTPError as error:
        print(error.read().decode(), file=sys.stderr)
        raise SystemExit(1)
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
