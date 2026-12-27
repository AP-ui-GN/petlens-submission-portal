#!/usr/bin/env python3
"""Regression tests for AI JSON serialization."""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts/ai"))
from infer_frames import json_safe  # noqa: E402


def assert_json(value):
    encoded = json.dumps(json_safe(value))
    return json.loads(encoded)


def main() -> int:
    nested = {
        "frames": [
            {
                "detections": [
                    {
                        "confidence": np.float32(0.6867),
                        "box": np.array([0.11, 0.22, 0.33, 0.44], dtype=np.float32),
                    }
                ],
                "dogCount": np.int64(1),
                "ok": np.bool_(True),
            }
        ],
        "score": np.float64(0.5),
    }
    decoded = assert_json(nested)
    box = decoded["frames"][0]["detections"][0]["box"]
    assert box == [0.11, 0.22, 0.33, 0.44] or all(isinstance(item, float) for item in box)
    assert decoded["frames"][0]["dogCount"] == 1
    assert decoded["frames"][0]["ok"] is True
    assert decoded["score"] == 0.5

    try:
        json.dumps({"box": [np.float32(0.1)]})
        raise SystemExit("plain json.dumps should reject numpy.float32")
    except TypeError:
        pass

    for bad in (math.nan, math.inf, -math.inf, np.float32("nan")):
        try:
            json_safe(bad)
            raise SystemExit(f"non-finite value was accepted: {bad}")
        except ValueError:
            pass

    print("json_safe regression tests passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
