#!/usr/bin/env python3
"""Inspect extracted video frames. Never reads filenames for classification."""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from typing import Any

try:
    import numpy as np
    from PIL import Image
except ImportError as error:
    raise SystemExit(
        f"AI runtime package is missing: {error}. Install requirements-ai.txt before running frame analysis."
    ) from error

DOG_CLASS = 16
INPUT_SIZE = 640


def laplacian_variance(gray: np.ndarray) -> float:
    kernel = np.array([[0, 1, 0], [1, -4, 1], [0, 1, 0]], dtype=np.float32)
    padded = np.pad(gray, 1, mode="edge")
    acc = np.zeros_like(gray, dtype=np.float32)
    for y in range(3):
        for x in range(3):
            acc += kernel[y, x] * padded[y : y + gray.shape[0], x : x + gray.shape[1]]
    return float(acc.var())


def letterbox(image: Image.Image, size: int = INPUT_SIZE) -> tuple[Image.Image, float, tuple[int, int]]:
    width, height = image.size
    scale = min(size / width, size / height)
    new_w, new_h = int(round(width * scale)), int(round(height * scale))
    resized = image.resize((new_w, new_h), Image.BILINEAR)
    canvas = Image.new("RGB", (size, size), (114, 114, 114))
    pad = ((size - new_w) // 2, (size - new_h) // 2)
    canvas.paste(resized, pad)
    return canvas, scale, pad


def nms(boxes: np.ndarray, scores: np.ndarray, threshold: float = 0.45) -> list[int]:
    if len(boxes) == 0:
        return []
    x1, y1, x2, y2 = boxes[:, 0], boxes[:, 1], boxes[:, 2], boxes[:, 3]
    areas = np.maximum(0, x2 - x1) * np.maximum(0, y2 - y1)
    order = scores.argsort()[::-1]
    keep: list[int] = []
    while order.size > 0:
        i = int(order[0])
        keep.append(i)
        if order.size == 1:
            break
        xx1 = np.maximum(x1[i], x1[order[1:]])
        yy1 = np.maximum(y1[i], y1[order[1:]])
        xx2 = np.minimum(x2[i], x2[order[1:]])
        yy2 = np.minimum(y2[i], y2[order[1:]])
        inter = np.maximum(0, xx2 - xx1) * np.maximum(0, yy2 - yy1)
        iou = inter / np.maximum(areas[i] + areas[order[1:]] - inter, 1e-6)
        order = order[1:][iou <= threshold]
    return keep


class DogDetector:
    def __init__(self, model_path: str | None):
        self.session = None
        self.input_name = "images"
        self.float16 = False
        if model_path and os.path.isfile(model_path):
            import onnxruntime as ort

            self.session = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
            spec = self.session.get_inputs()[0]
            self.input_name = spec.name
            self.float16 = "float16" in spec.type

    def detect(self, image: Image.Image) -> list[dict[str, Any]]:
        if self.session is None:
            return []
        canvas, scale, pad = letterbox(image)
        array = np.asarray(canvas).astype(np.float32) / 255.0
        tensor = np.transpose(array, (2, 0, 1))[None]
        if self.float16:
            tensor = tensor.astype(np.float16)
        raw = self.session.run(None, {self.input_name: tensor})[0]
        pred = np.asarray(raw[0], dtype=np.float32)
        obj = pred[:, 4]
        cls = pred[:, 5:]
        cls_ids = cls.argmax(1)
        scores = obj * cls.max(1)
        mask = (scores >= 0.25) & (cls_ids == DOG_CLASS)
        if not np.any(mask):
            return []
        chosen = pred[mask]
        chosen_scores = scores[mask]
        boxes = np.zeros((chosen.shape[0], 4), dtype=np.float32)
        boxes[:, 0] = chosen[:, 0] - chosen[:, 2] / 2
        boxes[:, 1] = chosen[:, 1] - chosen[:, 3] / 2
        boxes[:, 2] = chosen[:, 0] + chosen[:, 2] / 2
        boxes[:, 3] = chosen[:, 1] + chosen[:, 3] / 2
        keep = nms(boxes, chosen_scores)
        detections = []
        width, height = image.size
        for index in keep:
            x1, y1, x2, y2 = boxes[index]
            x1 = (x1 - pad[0]) / scale
            y1 = (y1 - pad[1]) / scale
            x2 = (x2 - pad[0]) / scale
            y2 = (y2 - pad[1]) / scale
            detections.append(
                {
                    "label": "dog",
                    "confidence": round(float(chosen_scores[index]), 4),
                    "box": [
                        round(float(max(0, x1)) / width, 4),
                        round(float(max(0, y1)) / height, 4),
                        round(float(min(width, x2)) / width, 4),
                        round(float(min(height, y2)) / height, 4),
                    ],
                }
            )
        return detections


def frame_metrics(path: str, detector: DogDetector) -> dict[str, Any]:
    image = Image.open(path).convert("RGB")
    gray = np.asarray(image.convert("L"), dtype=np.float32)
    brightness = float(gray.mean())
    blur = laplacian_variance(gray)
    detections = detector.detect(image)
    primary = max(detections, key=lambda item: item["confidence"], default=None)
    aspect = None
    coverage = None
    if primary:
        x1, y1, x2, y2 = primary["box"]
        box_w = max(x2 - x1, 1e-6)
        box_h = max(y2 - y1, 1e-6)
        aspect = float(box_w / box_h)
        coverage = float(box_w * box_h)
    return {
        "width": image.size[0],
        "height": image.size[1],
        "brightness": round(brightness, 3),
        "blur": round(blur, 3),
        "dogCount": len(detections),
        "detections": detections,
        "aspect": None if aspect is None else round(aspect, 4),
        "coverage": None if coverage is None else round(coverage, 4),
        "gray": gray,
    }


def motion_score(frames: list[np.ndarray]) -> float:
    if len(frames) < 2:
        return 0.0
    diffs = []
    for previous, current in zip(frames, frames[1:]):
        if previous.shape != current.shape:
            continue
        diffs.append(float(np.mean(np.abs(current - previous))))
    return float(np.mean(diffs)) if diffs else 0.0


def classify_quality(frames: list[dict[str, Any]], duration_ms: int | None, width: int | None, height: int | None) -> tuple[str, float, str]:
    reasons = []
    if duration_ms is not None and duration_ms < 800:
        reasons.append("extremely short footage")
    if width is not None and height is not None and (width < 320 or height < 240):
        reasons.append("low resolution")
    blur = float(np.mean([frame["blur"] for frame in frames])) if frames else 0
    brightness = float(np.mean([frame["brightness"] for frame in frames])) if frames else 0
    if blur < 18:
        reasons.append("excessive blur")
    if brightness < 28:
        reasons.append("inadequate lighting")
    if brightness > 245:
        reasons.append("overexposed frames")
    if reasons:
        unusable = "extremely short footage" in reasons or "excessive blur" in reasons and blur < 8
        return ("unusable" if unusable else "limited", 0.78 if unusable else 0.7, "; ".join(reasons))
    return ("usable", 0.74, "sampled frames have usable sharpness, lighting, and resolution")


def classify_visibility(frames: list[dict[str, Any]]) -> tuple[str, int, float, str]:
    counts = [frame["dogCount"] for frame in frames]
    max_dogs = max(counts) if counts else 0
    visible_frames = sum(1 for count in counts if count > 0)
    if not frames:
        return ("unclear", 0, 0.2, "no frames were extracted")
    if max_dogs == 0:
        return ("not_visible", 0, 0.72, "the detector did not find a dog in the sampled frames")
    if max_dogs > 1:
        return ("multiple", max_dogs, 0.7, "more than one dog was detected")
    coverages = [frame["coverage"] for frame in frames if frame["coverage"] is not None]
    mean_coverage = float(np.mean(coverages)) if coverages else 0
    if visible_frames < max(1, len(frames) // 2):
        return ("partial", 1, 0.62, "the dog is missing from several sampled frames")
    if mean_coverage < 0.04:
        return ("partial", 1, 0.6, "the detected dog occupies a small part of the frame")
    if mean_coverage > 0.92:
        return ("partial", 1, 0.58, "the dog fills the frame and may be cropped")
    return ("full_body", 1, 0.68, "a dog was detected across the sampled frames")


def classify_angle(frames: list[dict[str, Any]]) -> tuple[str, float, str]:
    aspects = [frame["aspect"] for frame in frames if frame["aspect"] is not None]
    if len(aspects) < 2:
        return ("unknown", 0.34, "not enough dog detections to judge camera angle")
    spread = max(aspects) - min(aspects)
    if spread > 0.55:
        return ("multiple", 0.57, "dog silhouette proportions change across the clip")
    median = float(np.median(aspects))
    if median >= 1.35:
        return ("side", 0.63, "the detected dog is wider than it is tall, which is common in side views")
    if median <= 0.85:
        return ("unknown", 0.48, "the dog faces toward or away from the camera; front and rear are not distinguished reliably")
    return ("unknown", 0.42, "the silhouette is not distinctive enough for a camera-angle label")


def classify_gait(motion: float, duration_ms: int | None, visibility: str) -> tuple[str, float, str]:
    if visibility in {"not_visible", "unclear"}:
        return ("unknown", 0.3, "gait is not suggested when a dog is not clearly visible")
    if duration_ms is not None and duration_ms < 800:
        return ("unknown", 0.28, "the clip is too short for a gait suggestion")
    if motion < 2.2:
        return ("unknown", 0.4, "sampled frames show little movement")
    if motion < 8:
        return ("walk", 0.52, "frame-to-frame change is modest")
    if motion < 16:
        return ("trot", 0.5, "frame-to-frame change is moderate")
    return ("run", 0.5, "frame-to-frame change is high")


def band(confidence: float, high: float, medium: float) -> str:
    if confidence >= high:
        return "high"
    if confidence >= medium:
        return "medium"
    return "low"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--frames", required=True, help="JSON list of {path, timestampMs}")
    parser.add_argument("--model", default=os.environ.get("PETLENS_AI_MODEL_PATH", "models/yolov5n.onnx"))
    parser.add_argument("--duration-ms", type=int, default=0)
    parser.add_argument("--width", type=int, default=0)
    parser.add_argument("--height", type=int, default=0)
    parser.add_argument("--high", type=float, default=0.86)
    parser.add_argument("--medium", type=float, default=0.55)
    args = parser.parse_args()
    frames_spec = json.loads(args.frames)
    require_ai_runtime()
    detector = DogDetector(args.model if os.path.isfile(args.model) else None)
    analyzed = []
    grays = []
    for item in frames_spec:
        metrics = frame_metrics(item["path"], detector)
        grays.append(metrics.pop("gray"))
        metrics["timestampMs"] = item["timestampMs"]
        analyzed.append(metrics)
    duration = args.duration_ms or None
    quality, quality_conf, quality_reason = classify_quality(analyzed, duration, args.width or None, args.height or None)
    visibility, dog_count, vis_conf, vis_reason = classify_visibility(analyzed)
    angle, angle_conf, angle_reason = classify_angle(analyzed)
    gait, gait_conf, gait_reason = classify_gait(motion_score(grays), duration, visibility)
    if quality == "unusable":
        angle, gait = "unknown", "unknown"
        angle_conf = min(angle_conf, 0.3)
        gait_conf = min(gait_conf, 0.3)
    overall = float(min(quality_conf, vis_conf, max(angle_conf, 0.35), max(gait_conf, 0.35)))
    if angle == "unknown" or gait == "unknown" or quality != "usable":
        overall = min(overall, args.medium - 0.01)
    result = {
        "modelId": "yolov5n-coco" if detector.session is not None else "frame-metrics-only",
        "modelVersion": "7.0" if detector.session is not None else "1",
        "inferenceMethod": "ffmpeg-frames+onnx-yolov5n" if detector.session is not None else "ffmpeg-frames+quality-metrics",
        "cameraAngle": angle,
        "cameraAngleConfidence": round(angle_conf, 4),
        "gait": gait,
        "gaitConfidence": round(gait_conf, 4),
        "dogVisibility": visibility,
        "dogCount": dog_count,
        "quality": quality,
        "qualityConfidence": round(quality_conf, 4),
        "overallConfidence": round(overall, 4),
        "confidenceBand": band(overall, args.high, args.medium),
        "reason": "; ".join([angle_reason, gait_reason, vis_reason, quality_reason]),
        "frames": analyzed,
        "detectorAvailable": detector.session is not None,
    }
    json.dump(json_safe(result), sys.stdout)
    return 0


def require_ai_runtime() -> None:
    try:
        import onnxruntime  # noqa: F401
    except ImportError as error:
        raise SystemExit(
            f"AI runtime package is missing: {error}. Install requirements-ai.txt before running frame analysis."
        ) from error


def json_safe(value: Any) -> Any:
    if isinstance(value, dict):
        return {str(key): json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_safe(item) for item in value]
    if isinstance(value, np.ndarray):
        return json_safe(value.tolist())
    if isinstance(value, np.generic):
        value = value.item()
    if value is None or isinstance(value, (str, bool)):
        return value
    if isinstance(value, int) and not isinstance(value, bool):
        return int(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("Inference produced a non-finite number.")
        return float(value)
    raise TypeError(f"Inference output is not JSON serializable: {type(value).__name__}")


if __name__ == "__main__":
    raise SystemExit(main())
