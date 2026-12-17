#!/usr/bin/env python3
"""Download PetLens videos through the PetLens API.

Set PETLENS_API_BASE and PETLENS_API_TOKEN. This program does not read Google credentials.

Dataset access, the default, requests videos the portal has marked approved. Owner access
omits that filter so an owner, admin, or reviewer token receives whatever that role is
allowed to list. The portal still decides. A dataset token cannot download an unapproved video.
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


def join_url(base: str, path: str) -> str:
    if path.startswith("http://") or path.startswith("https://"):
        return path
    return base.rstrip("/") + "/" + path.lstrip("/")


def request_json(base: str, token: str, path: str, attempts: int = 3) -> dict:
    url = join_url(base, path)
    last_error: Exception | None = None
    for attempt in range(attempts):
        request = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
        try:
            with urllib.request.urlopen(request) as response:
                raw = response.read()
            return json.loads(raw.decode()) if raw else {}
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


def local_name(directory: str, video_id: str, original: str | None) -> str:
    base = os.path.basename(original or f"{video_id}.bin") or f"{video_id}.bin"
    plain = os.path.join(directory, base)
    if not os.path.exists(plain):
        return plain
    unique = os.path.join(directory, f"{video_id}__{base}")
    if os.path.exists(unique):
        raise RuntimeError(f"Refusing to overwrite {unique}")
    return unique


def stream_download(base: str, token: str, url: str, destination: str, expected_sha: str | None, attempts: int = 3) -> None:
    partial = destination + ".partial"
    if os.path.exists(destination):
        raise RuntimeError(f"Refusing to overwrite {destination}")
    full = join_url(base, url)
    last_error: Exception | None = None
    for attempt in range(attempts):
        hasher = hashlib.sha256()
        written = 0
        try:
            request = urllib.request.Request(full, headers={"Authorization": f"Bearer {token}"})
            with urllib.request.urlopen(request) as response, open(partial, "wb") as handle:
                expected_length = response.headers.get("Content-Length")
                while True:
                    chunk = response.read(256 * 1024)
                    if not chunk:
                        break
                    handle.write(chunk)
                    hasher.update(chunk)
                    written += len(chunk)
                    print(f"{os.path.basename(destination)} {written}", file=sys.stderr)
                if expected_length and written != int(expected_length):
                    raise RuntimeError(f"Incomplete download for {destination}: received {written} of {expected_length} bytes.")
            digest = hasher.hexdigest()
            if expected_sha and digest != expected_sha:
                raise RuntimeError(f"SHA-256 mismatch for {destination}.")
            os.replace(partial, destination)
            return
        except urllib.error.HTTPError as error:
            if error.code < 500 and error.code != 429:
                raise
            last_error = error
        except urllib.error.URLError as error:
            last_error = error
        except RuntimeError as error:
            last_error = error
            if os.path.exists(partial):
                os.remove(partial)
            if "SHA-256" in str(error) or "Incomplete" in str(error):
                raise
        time.sleep(0.2 * (attempt + 1))
    if os.path.exists(partial):
        os.remove(partial)
    if last_error:
        raise last_error
    raise RuntimeError(f"The download failed for {destination}.")


def main() -> int:
    parser = argparse.ArgumentParser(description="Download PetLens videos through the API")
    parser.add_argument("--breed", default="")
    parser.add_argument("--gait-type", default="")
    parser.add_argument("--submission", default="")
    parser.add_argument("--out", default=".")
    parser.add_argument("--manifest-only", action="store_true")
    parser.add_argument("--access", choices=("dataset", "owner"), default="dataset")
    args = parser.parse_args()
    base = os.environ.get("PETLENS_API_BASE", "")
    token = os.environ.get("PETLENS_API_TOKEN", "")
    if not base or not token:
        print("Set PETLENS_API_BASE and PETLENS_API_TOKEN.", file=sys.stderr)
        return 2
    query_params = {"breed": args.breed, "gait_type": args.gait_type, "submission": args.submission}
    if args.access == "dataset":
        query_params["review_status"] = "approved"
    query = urllib.parse.urlencode({key: value for key, value in query_params.items() if value})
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
            "access": args.access,
        }
        if not args.manifest_only and entry["url"]:
            destination = local_name(args.out, row["id"], row.get("original_filename"))
            stream_download(base, token, entry["url"], destination, entry["sha256"])
            entry["path"] = destination
        files.append(entry)
    manifest_path = os.path.join(args.out, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as handle:
        json.dump({"files": files, "access": args.access}, handle, indent=2)
        handle.write("\n")
    print(manifest_path)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except urllib.error.HTTPError as error:
        print(error.read().decode() or f"HTTP {error.code}", file=sys.stderr)
        raise SystemExit(1)
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
