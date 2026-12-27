#!/usr/bin/env python3
"""Evaluate the local frame pipeline on the labelled fixture clips."""

from __future__ import annotations

import json
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "tests/ai/fixtures"
LABELS = {
    "dark.mp4": {"quality": "limited_or_unusable", "dog": False},
    "blur.mp4": {"quality": "limited_or_unusable", "dog": False},
    "sharp.mp4": {"quality": "usable_or_limited", "dog": False},
    "short-lowres.mp4": {"quality": "limited_or_unusable", "dog": False},
    "dog-still.mp4": {"quality": "any", "dog": True},
}


def extract(video: Path, out: Path) -> list[dict]:
    frames = []
    for index, stamp in enumerate((0.0, 0.4, 0.8)):
        dest = out / f"frame-{index}.jpg"
        subprocess.run(
            ["ffmpeg", "-y", "-ss", f"{stamp:.3f}", "-i", str(video), "-frames:v", "1", "-q:v", "3", str(dest)],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        if dest.exists():
            frames.append({"path": str(dest), "timestampMs": int(stamp * 1000)})
    return frames


def infer_with_probe(video: Path, frames: list[dict]) -> dict:
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", str(video)],
        check=True,
        capture_output=True,
        text=True,
    )
    info = json.loads(probe.stdout)
    stream = (info.get("streams") or [{}])[0]
    duration_ms = int(float((info.get("format") or {}).get("duration") or 0) * 1000)
    result = subprocess.run(
        [
            "python3",
            str(ROOT / "scripts/ai/infer_frames.py"),
            "--frames",
            json.dumps(frames),
            "--model",
            str(ROOT / "models/yolov5n.onnx"),
            "--duration-ms",
            str(duration_ms),
            "--width",
            str(stream.get("width") or 0),
            "--height",
            str(stream.get("height") or 0),
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(result.stdout)


def main() -> None:
    rows = []
    dog_tp = dog_fn = dog_fp = dog_tn = 0
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        for name, label in LABELS.items():
            video = FIXTURES / name
            frame_dir = tmp_path / name
            frame_dir.mkdir()
            frames = extract(video, frame_dir)
            prediction = infer_with_probe(video, frames)
            dog_pred = prediction["dogCount"] > 0
            if label["dog"] and dog_pred:
                dog_tp += 1
            elif label["dog"] and not dog_pred:
                dog_fn += 1
            elif not label["dog"] and dog_pred:
                dog_fp += 1
            else:
                dog_tn += 1
            rows.append({"file": name, "label": label, "prediction": {
                "quality": prediction["quality"],
                "dogCount": prediction["dogCount"],
                "cameraAngle": prediction["cameraAngle"],
                "gait": prediction["gait"],
                "confidenceBand": prediction["confidenceBand"],
                "reason": prediction["reason"],
            }})
    precision = dog_tp / (dog_tp + dog_fp) if dog_tp + dog_fp else 0
    recall = dog_tp / (dog_tp + dog_fn) if dog_tp + dog_fn else 0
    report = {
        "sampleCount": len(rows),
        "dogDetection": {"tp": dog_tp, "fp": dog_fp, "fn": dog_fn, "tn": dog_tn, "precision": precision, "recall": recall},
        "note": "This fixture set is too small for production accuracy claims. Camera-angle and gait labels are not treated as verified.",
        "rows": rows,
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
