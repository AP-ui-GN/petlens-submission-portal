import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadLocalEnv } from "../src/server/env-file";
import { runDisposablePreflight } from "../src/server/google/disposable-preflight";
import { readGoogleConfig } from "../src/server/google/config";
import { requestAccessToken } from "../src/server/google/auth";
import { migrate } from "../src/server/db/migrate";
import { getPool } from "../src/server/db/pool";
import { createResearchSubmission, prepareDriveTree, finalizePortalSubmission } from "../src/server/services/submissions";
import { currentConsentVersion } from "../src/server/services/consent";
import { reserveUpload } from "../src/server/uploads/sessions";
import { acceptDurableChunk, pushStagedBytes } from "../src/server/uploads/staging";
import { sessionDriveUploader } from "../src/server/storage/adapters/google-drive";
import { syncInventoryTabs } from "../src/server/google/sheets-mirror";
import { googleJson } from "../src/server/google/http";
import { readUploadLimits } from "../src/lib/limits";
import { mimeTypeFor } from "../src/lib/research-files";

loadLocalEnv(".env.disposable.local");

const STAGES = [1, 10, 25, 50, 100, 250, 500, 1000];
const stopAfter = Number(process.env.PETLENS_STRESS_STOP_AFTER ?? "1000");
const startAfter = Number(process.env.PETLENS_STRESS_START_AFTER ?? "0");

let apiCalls = 0;
let rateLimits = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input, init) => {
  apiCalls += 1;
  const response = await originalFetch(input, init);
  if (response.status === 429) rateLimits += 1;
  return response;
}) as typeof fetch;

function syntheticMp4() {
  const directory = mkdtempSync(path.join(tmpdir(), "petlens-stress-"));
  const file = path.join(directory, "clip.mp4");
  execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=15:duration=0.2", "-pix_fmt", "yuv420p", file], {
    stdio: "ignore",
  });
  return readFileSync(file);
}

async function createSubmission(suffix: string) {
  const consent = await currentConsentVersion();
  if (!consent) throw new Error("Consent version missing.");
  const created = await createResearchSubmission({
    fullName: "TEST DATA Researcher",
    email: `test.data.stress.${suffix}@example.edu`,
    organizationName: "TEST DATA Organization",
    fieldOfResearch: "TEST DATA gait",
    researchDetails: "TEST DATA / NOT APPROVED synthetic stress submission.",
    notes: "TEST DATA / NOT APPROVED. Synthetic files only. Consent is not approved.",
    idempotencyKey: crypto.randomUUID(),
    consentVersionId: consent.id,
    consentAccepted: true,
    consentBodySha256: consent.bodySha256,
  });
  if (!created.uploadToken) throw new Error("Upload token missing.");
  return { ...created, uploadToken: created.uploadToken };
}

async function main() {
  if (process.env.PETLENS_DISPOSABLE_GOOGLE !== "1") throw new Error("Disposable mode is not enabled.");
  const preflight = await runDisposablePreflight();
  const config = readGoogleConfig();
  if (!config) throw new Error("Disposable Google config is incomplete.");
  await migrate();
  const bytes = syntheticMp4();
  const sourceHash = createHash("sha256").update(bytes).digest("hex");
  const results = [];
  for (const count of STAGES) {
    if (count > stopAfter) break;
    if (count <= startAfter) continue;
    await runDisposablePreflight();
    const beforeCalls = apiCalls;
    const beforeLimits = rateLimits;
    const heapBefore = process.memoryUsage().heapUsed;
    const created = await createSubmission(`${count}-${Date.now()}`);
    const tree = await prepareDriveTree(config, created.submissionId);
    const token = await requestAccessToken(config, fetch);
    const started = Date.now();
    let failed = 0;
    const fileIds: string[] = [];
    for (let index = 0; index < count; index += 1) {
      try {
        const session = await reserveUpload({
          submissionId: created.submissionId,
          clientFileKey: crypto.randomUUID(),
          name: index % 7 === 0 ? "same.mp4" : `clip-${index}.mp4`,
          relativePath: index % 7 === 0 ? "same.mp4" : `clip-${index}.mp4`,
          category: "video",
          size: bytes.byteLength,
          mimeType: mimeTypeFor("clip.mp4"),
          maxSubmissionBytes: readUploadLimits().maxSubmissionBytes,
        });
        await acceptDurableChunk(session.id, 0, bytes);
        const pushed = await pushStagedBytes({
          sessionId: session.id,
          provider: sessionDriveUploader(token, fetch),
          containerId: tree.videosId,
        });
        fileIds.push(pushed.fileId);
      } catch (error) {
        failed += 1;
        if (failed > 3) throw error;
      }
    }
    const uploadMs = Date.now() - started;
    const stored = await getPool().query<{ videos: number; drive_ids: number; hashes: number; names: number }>(
      `SELECT COUNT(v.id)::int AS videos,
              COUNT(DISTINCT so.provider_object_id)::int AS drive_ids,
              COUNT(DISTINCT so.sha256)::int AS hashes,
              COUNT(DISTINCT so.original_filename)::int AS names
       FROM videos v
       JOIN submissions s ON s.id = v.submission_id
       JOIN storage_objects so ON so.id = v.storage_object_id
       WHERE s.public_id = $1`,
      [created.submissionId],
    );
    const sample = await getPool().query<{ sha256: Buffer | null; size_bytes: string; original_filename: string }>(
      `SELECT so.sha256, so.size_bytes::text, so.original_filename
       FROM videos v
       JOIN submissions s ON s.id = v.submission_id
       JOIN storage_objects so ON so.id = v.storage_object_id
       WHERE s.public_id = $1
       ORDER BY v.id
       LIMIT 1`,
      [created.submissionId],
    );
    const storedHash = sample.rows[0]?.sha256 ? Buffer.from(sample.rows[0].sha256).toString("hex") : "";
    await finalizePortalSubmission({
      config,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken,
      failedCount: failed,
      record: {
        fullName: "TEST DATA Researcher",
        email: `test.data.stress.${count}@example.edu`,
        organizationName: "TEST DATA Organization",
        fieldOfResearch: "TEST DATA gait",
        researchDetails: "TEST DATA / NOT APPROVED synthetic stress submission.",
        notes: "TEST DATA / NOT APPROVED. Synthetic files only. Consent is not approved.",
      },
    });
    const syncStarted = Date.now();
    await syncInventoryTabs(config, fetch, created.submissionId);
    const syncMs = Date.now() - syncStarted;
    const sheetToken = await requestAccessToken(config, fetch);
    const sheet = await googleJson<{ values?: string[][] }>(
      fetch,
      `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}/values/${encodeURIComponent("VIDEO INVENTORY!A1:AZ")}`,
      sheetToken,
    );
    const sheetRows = (sheet.values ?? []).slice(1).filter((row) => row[1] === created.submissionId);
    const stage = {
      videos: count,
      submissionId: created.submissionId,
      uploadMs,
      averageUploadMs: Math.round(uploadMs / count),
      failed,
      dbVideos: stored.rows[0]?.videos ?? 0,
      driveIds: stored.rows[0]?.drive_ids ?? 0,
      uniqueDriveIdsInLoop: new Set(fileIds).size,
      sourceBytes: bytes.byteLength,
      storedBytes: Number(sample.rows[0]?.size_bytes ?? 0),
      sourceHashMatches: storedHash === sourceHash,
      sheetRows: sheetRows.length,
      syncMs,
      apiCalls: apiCalls - beforeCalls,
      rateLimits: rateLimits - beforeLimits,
      heapMb: Math.round((process.memoryUsage().heapUsed - heapBefore) / 1024 / 1024),
    };
    results.push(stage);
    console.log(JSON.stringify(stage));
    if (failed > 0 || stage.dbVideos !== count || stage.driveIds !== count || stage.sheetRows !== count || !stage.sourceHashMatches) {
      throw new Error(`Stage ${count} was not stable.`);
    }
  }
  const report = {
    preflight: { account: preflight.account, rootName: preflight.rootName, spreadsheetTitle: preflight.spreadsheetTitle },
    sourceHash,
    results,
    apiCalls,
    rateLimits,
  };
  writeFileSync("/tmp/petlens-hardening-live-stress.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ done: true, stages: results.length, apiCalls, rateLimits }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "stress failed");
  process.exit(1);
});
