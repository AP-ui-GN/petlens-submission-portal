import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { getPool } from "@/server/db/pool";
import { readAiSettings } from "@/server/ai/config";
import { inferFrames } from "@/server/ai/infer";
import { applySuggestedSort } from "@/server/ai/sort";
import { downloadStoredObject } from "@/server/storage/download";
import { extractFrames, sampleTimestamps } from "@/server/media/frames";
import { log } from "@/server/log";

export async function analyzeVideo(videoId: number) {
  const settings = readAiSettings();
  const video = await getPool().query<{
    id: string;
    public_id: string;
    submission_id: string;
    provider: string | null;
    provider_object_id: string | null;
    duration_ms: number | null;
    width: number | null;
    height: number | null;
    human_locked: boolean;
  }>(
    `SELECT v.id::text, v.public_id, v.submission_id::text, so.provider, so.provider_object_id,
            tm.duration_ms, tm.width, tm.height,
            EXISTS (
              SELECT 1 FROM video_classification_reviews r
              WHERE r.video_id = v.id AND r.review_status IN ('accepted', 'corrected', 'unusable', 'unknown')
            ) AS human_locked
     FROM videos v
     LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     LEFT JOIN video_technical_metadata tm ON tm.video_id = v.id
     WHERE v.id = $1`,
    [videoId],
  );
  const row = video.rows[0];
  if (!row) throw new Error("The video does not exist.");
  const analysis = await getPool().query<{ id: string }>(
    `INSERT INTO video_ai_analyses (video_id, status, model_id, model_version, inference_method)
     VALUES ($1, 'running', $2, $3, 'pending')
     RETURNING id::text`,
    [videoId, settings.modelId, settings.modelVersion],
  );
  const analysisId = Number(analysis.rows[0]?.id);
  if (!settings.enabled) {
    await finishUnavailable(analysisId, "AI analysis is disabled.");
    return { analysisId, status: "unavailable" as const };
  }
  if (!row.provider_object_id || row.provider === "gdrive") {
    await finishUnavailable(analysisId, "The stored file is not available in PetLens object storage.");
    return { analysisId, status: "unavailable" as const };
  }
  const directory = await mkdtemp(path.join(tmpdir(), "petlens-ai-"));
  try {
    const source = path.join(directory, "source");
    await downloadStoredObject(row.provider_object_id, source, row.provider ?? undefined);
    const durationMs = row.duration_ms ?? 0;
    const timestamps = sampleTimestamps(durationMs, settings.sampleCount);
    const frames = await extractFrames(source, path.join(directory, "frames"), timestamps);
    const inferred = await inferFrames({
      frames,
      durationMs: row.duration_ms,
      width: row.width,
      height: row.height,
    });
    const suggested = inferred.confidenceBand === "high" && inferred.quality === "usable" ? "incoming" : "ai_review";
    await getPool().query(
      `UPDATE video_ai_analyses
       SET status = 'succeeded', model_id = $2, model_version = $3, inference_method = $4,
           sample_timestamps_ms = $5, camera_angle = $6, camera_angle_confidence = $7, gait = $8, gait_confidence = $9,
           dog_visibility = $10, dog_count = $11, quality = $12, quality_confidence = $13, overall_confidence = $14,
           confidence_band = $15, suggested_collection = $16, reason = $17, evidence = $18::jsonb, finished_at = now()
       WHERE id = $1`,
      [
        analysisId,
        inferred.modelId,
        inferred.modelVersion,
        inferred.inferenceMethod,
        timestamps,
        inferred.cameraAngle,
        inferred.cameraAngleConfidence,
        inferred.gait,
        inferred.gaitConfidence,
        inferred.dogVisibility,
        inferred.dogCount,
        inferred.quality,
        inferred.qualityConfidence,
        inferred.overallConfidence,
        inferred.confidenceBand,
        suggested,
        inferred.reason,
        JSON.stringify({ frames: inferred.frames, detectorAvailable: inferred.detectorAvailable }),
      ],
    );
    for (const frame of inferred.frames) {
      await getPool().query(
        `INSERT INTO video_ai_frames (analysis_id, timestamp_ms, blur_score, brightness, dog_count, detections)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [analysisId, frame.timestampMs, frame.blur, frame.brightness, frame.dogCount, JSON.stringify(frame.detections ?? [])],
      );
    }
    await getPool().query(
      `INSERT INTO video_classification_reviews (video_id, analysis_id, review_status)
       VALUES ($1, $2, 'pending')
       ON CONFLICT (video_id) DO UPDATE
         SET analysis_id = CASE
           WHEN video_classification_reviews.review_status IN ('accepted', 'corrected', 'unusable', 'unknown')
           THEN video_classification_reviews.analysis_id
           ELSE EXCLUDED.analysis_id
         END,
         updated_at = now()`,
      [videoId, analysisId],
    );
    if (!row.human_locked) {
      await applySuggestedSort({
        videoId,
        submissionId: Number(row.submission_id),
        confidenceBand: inferred.confidenceBand,
        quality: inferred.quality,
      });
    }
    await getPool().query(
      `INSERT INTO video_classification_history (video_id, actor_type, actor_id, action, after)
       VALUES ($1, 'system', 'ai', 'ai.classified', $2::jsonb)`,
      [videoId, JSON.stringify({ analysisId, cameraAngle: inferred.cameraAngle, gait: inferred.gait, confidence: inferred.overallConfidence })],
    );
    return { analysisId, status: "succeeded" as const, inferred };
  } catch (error) {
    const message = error instanceof Error ? error.message : "AI analysis failed.";
    await getPool().query(
      `UPDATE video_ai_analyses SET status = 'failed', error = $2, finished_at = now() WHERE id = $1`,
      [analysisId, message],
    );
    log("error", "ai.analyze_failed", { videoId, error: message });
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function finishUnavailable(analysisId: number, error: string) {
  await getPool().query(
    `UPDATE video_ai_analyses SET status = 'unavailable', error = $2, finished_at = now() WHERE id = $1`,
    [analysisId, error],
  );
}
