#!/usr/bin/env python3
"""Download approved PetLens videos through the PetLens API.

Uses PETLENS_API_BASE and PETLENS_API_TOKEN. Google credentials are never read or sent.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request


def request(base: str, token: str, path: str, method: str = "GET", body: dict | None = None) -> dict:
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(
        base.rstrip("/") + path,
        data=data,
        method=method,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req) as response:
        raw = response.read().decode()
        return json.loads(raw) if raw else {}


def main() -> int:
    parser = argparse.ArgumentParser(description="Download a filtered PetLens video set")
    parser.add_argument("--breed", default="")
    parser.add_argument("--gait-type", default="")
    parser.add_argument("--out", default=".")
    args = parser.parse_args()
    base = os.environ.get("PETLENS_API_BASE", "")
    token = os.environ.get("PETLENS_API_TOKEN", "")
    if not base or not token:
        print("Set PETLENS_API_BASE and PETLENS_API_TOKEN.", file=sys.stderr)
        return 2
    query = urllib.parse.urlencode({key: value for key, value in {"breed": args.breed, "gait_type": args.gait_type, "review_status": "approved"}.items() if value})
    listing = request(base, token, f"/api/v1/videos?{query}")
    os.makedirs(args.out, exist_ok=True)
    manifest_path = os.path.join(args.out, "manifest.json")
    files = []
    for row in listing.get("data", []):
        download = request(base, token, f"/api/v1/videos/{row['id']}/download")
        files.append({"id": row["id"], "sha256": row.get("sha256"), "url": download.get("url"), "expires_at": download.get("expires_at")})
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
