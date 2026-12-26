# PetLens AI classification pipeline

PetLens inspects sampled video frames. Filenames are never used as classification evidence.

## Process

1. Upload completes and the stored object is verified.
2. The worker probes the file with FFprobe.
3. FFmpeg extracts frames at several timestamps across the clip.
4. A local YOLOv5n ONNX model looks for dogs. Frame metrics measure blur, brightness, and motion.
5. The worker stores the prediction, confidence, model id, model version, sample timestamps, and a reason.
6. Low or medium confidence, or limited quality, sends the submission to `04 — AI Classification Review`.
7. A human can accept, correct, mark unknown, or flag unusable footage.
8. Human corrections stay in place if the video is analyzed again.
9. Approval remains a separate administrator action.

## Model

- Identifier: `yolov5n-coco`
- Version: `7.0`
- Runtime: ONNX Runtime on CPU
- Weights: `models/yolov5n.onnx`
- Private footage stays on the worker. No external AI API is called.

The detector can find dogs. Camera angle and gait are suggestions with conservative confidence. Front and rear views are not distinguished reliably. Breed, age, weight, and health are never inferred from video.

## Thresholds

Defaults:

- High: `0.86`
- Medium: `0.55`

These defaults are configurable. They are not a claim of production accuracy. The current labelled fixture set is too small for that claim. Uncertain results go to human review.

## Availability

If analysis is disabled or fails, submission, storage, and download continue. AI cannot approve a dataset or grant access.
