export type AiSettings = {
  enabled: boolean;
  modelId: string;
  modelVersion: string;
  modelPath: string;
  highConfidence: number;
  mediumConfidence: number;
  sampleCount: number;
};

export function readAiSettings(env: NodeJS.ProcessEnv = process.env): AiSettings {
  return {
    enabled: env.PETLENS_AI_ENABLED !== "0",
    modelId: env.PETLENS_AI_MODEL_ID?.trim() || "yolov5n-coco",
    modelVersion: env.PETLENS_AI_MODEL_VERSION?.trim() || "7.0",
    modelPath: env.PETLENS_AI_MODEL_PATH?.trim() || "models/yolov5n.onnx",
    highConfidence: bounded(env.PETLENS_AI_HIGH_CONFIDENCE, 0.86),
    mediumConfidence: bounded(env.PETLENS_AI_MEDIUM_CONFIDENCE, 0.55),
    sampleCount: Math.max(3, Math.min(24, Number(env.PETLENS_AI_SAMPLE_COUNT ?? 8) || 8)),
  };
}

function bounded(raw: string | undefined, fallback: number) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || value > 1) return fallback;
  return value;
}
