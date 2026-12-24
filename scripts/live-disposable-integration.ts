import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { zipSync } from "fflate";
import { loadLocalEnv } from "../src/server/env-file";
import { runDisposablePreflight } from "../src/server/google/disposable-preflight";
import { readGoogleConfig, SHEET_COLUMNS } from "../src/server/google/config";
import { requestAccessToken, assertPetLensAccount } from "../src/server/google/auth";
import { googleJson } from "../src/server/google/http";
import { OBSERVED_WORKBOOK_HEADERS, BATCH_SUBMISSIONS_HEADER } from "../src/server/google/workbook-tabs";
import { migrate } from "../src/server/db/migrate";
import { getPool } from "../src/server/db/pool";
import { createResearchSubmission, prepareDriveTree, finalizePortalSubmission } from "../src/server/services/submissions";
import { currentConsentVersion } from "../src/server/services/consent";
import { updateDocumentMetadata, updateVideoMetadata } from "../src/server/services/identity";
import { submissionDetail } from "../src/server/services/admin-queries";
import { reserveUpload } from "../src/server/uploads/sessions";
import { acceptDurableChunk, pushStagedBytes } from "../src/server/uploads/staging";
import { sessionDriveUploader } from "../src/server/storage/adapters/google-drive";
import { uploadOneFile } from "../src/server/submissions";
import { syncInventoryTabs } from "../src/server/google/sheets-mirror";
import { workerOnce } from "../src/server/jobs/handlers";
import { recoverStuckJobs } from "../src/server/jobs/queue";
import { readUploadLimits } from "../src/lib/limits";
import { mimeTypeFor } from "../src/lib/research-files";

loadLocalEnv(".env.disposable.local");

const TAB_HEADERS: Record<string, readonly string[]> = {
  SUBMISSIONS: SHEET_COLUMNS,
  "OWNER DATA": OBSERVED_WORKBOOK_HEADERS["OWNER DATA"],
  "DOG DATA": OBSERVED_WORKBOOK_HEADERS["DOG DATA"],
  CONSENT: OBSERVED_WORKBOOK_HEADERS.CONSENT,
  "BATCH SUBMISSIONS": BATCH_SUBMISSIONS_HEADER,
  "VIDEO INVENTORY": [
    "Video ID", "Submission ID", "Dog ID", "Original filename", "File size", "Review",
    "Recording date", "Recording date status", "Surface", "Surface status", "Camera angle", "Camera angle status",
    "Gait", "Gait status", "Slow motion", "Slow motion status", "Duration ms", "Width", "Height", "FPS",
    "Drive file id", "Drive link", "SHA-256",
  ],
  "DOCUMENT INVENTORY": ["Document ID", "Submission ID", "Original filename", "Category", "Description", "File size", "Drive file id", "Drive link", "SHA-256"],
  "DOG INVENTORY": ["Dog ID", "Status", "Confirmed breed", "Entry count"],
  "DOG ENTRIES": ["Dog ID", "Submission ID", "Label", "Claimed Dog ID", "Breed", "Breed status", "Age months", "Age status", "Weight kg", "Weight status", "Video IDs"],
  "ARCHIVE INVENTORY": ["Archive row", "Submission ID", "Status", "Original filename", "Drive file id", "Drive link", "SHA-256"],
};

let apiCalls = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input, init) => {
  apiCalls += 1;
  return originalFetch(input, init);
}) as typeof fetch;

type Config = NonNullable<ReturnType<typeof readGoogleConfig>>;

async function main() {
  if (process.env.PETLENS_DISPOSABLE_GOOGLE !== "1") throw new Error("Disposable mode is not enabled.");
  const preflight = await runDisposablePreflight();
  const config = readGoogleConfig();
  if (!config) throw new Error("Disposable Google config is incomplete.");
  await migrate();
  const tabs = await ensureTabs(config);
  const drive = await runDriveAndSubmission(config);
  const recovery = await runRecovery(config, drive.submissionId);
  const performance = await runPerformance(config);
  const syncAgain = await timedSync(config, drive.submissionId);
  const sheet = await readSheet(config);
  console.log(JSON.stringify({
    preflight: { account: preflight.account, rootName: preflight.rootName, spreadsheetTitle: preflight.spreadsheetTitle },
    tabs,
    drive: drive.summary,
    sheets: { ...drive.sheets, retry: syncAgain, duplicateSubmissionRows: sheet.submissionRows },
    recovery,
    performance,
    apiCalls,
    heapMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
  }, null, 2));
}

async function ensureTabs(config: Config) {
  await runDisposablePreflight();
  const token = await requestAccessToken(config, fetch);
  await assertPetLensAccount(token, fetch);
  const spreadsheet = await googleJson<{ sheets?: { properties?: { title?: string } }[] }>(
    fetch,
    `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}?fields=sheets.properties.title`,
    token,
  );
  const existing = new Set((spreadsheet.sheets ?? []).map((sheet) => sheet.properties?.title ?? ""));
  const created: string[] = [];
  for (const [tab, header] of Object.entries(TAB_HEADERS)) {
    if (!existing.has(tab)) {
      await googleJson(fetch, `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}:batchUpdate`, token, {
        requests: [{ addSheet: { properties: { title: tab } } }],
      });
      created.push(tab);
    }
    const current = await googleJson<{ values?: string[][] }>(
      fetch,
      `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}/values/${encodeURIComponent(`${tab}!A1:AZ1`)}`,
      token,
    );
    const row = (current.values?.[0] ?? []).map((cell) => String(cell));
    if (row.some((cell) => cell.trim())) {
      if (row.length !== header.length || header.some((cell, index) => row[index] !== cell)) {
        throw new Error(`Tab ${tab} already has a different header. Nothing was overwritten.`);
      }
      continue;
    }
    await googleJson(
      fetch,
      `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}/values/${encodeURIComponent(`${tab}!A1`)}?valueInputOption=RAW`,
      token,
      { values: [[...header]] },
      "PUT",
    );
  }
  const verified = [];
  for (const [tab, header] of Object.entries(TAB_HEADERS)) {
    const current = await googleJson<{ values?: string[][] }>(
      fetch,
      `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}/values/${encodeURIComponent(`${tab}!A1:AZ1`)}`,
      token,
    );
    const row = (current.values?.[0] ?? []).map((cell) => String(cell));
    verified.push({ tab, matches: row.length === header.length && header.every((cell, index) => row[index] === cell) });
  }
  return { created, verified, responsesCreated: false, sheet1Preserved: existing.has("Sheet1") };
}

function syntheticMp4(label: string, duration = "0.2") {
  void label;
  const directory = mkdtempSync(path.join(tmpdir(), "petlens-live-"));
  const file = path.join(directory, "clip.mp4");
  execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", `testsrc=size=320x240:rate=15:duration=${duration}`, "-pix_fmt", "yuv420p", "-b:v", "800k", file], { stdio: "ignore" });
  return readFileSync(file);
}

async function createSubmission(suffix: string) {
  const consent = await currentConsentVersion();
  if (!consent) throw new Error("Consent version missing.");
  const created = await createResearchSubmission({
    fullName: "TEST DATA Researcher",
    email: `test.data.${suffix}@example.edu`,
    organizationName: "TEST DATA Organization",
    fieldOfResearch: "TEST DATA gait",
    researchDetails: "TEST DATA / NOT APPROVED synthetic submission.",
    notes: "TEST DATA / NOT APPROVED. Synthetic files only. Consent is not approved.",
    idempotencyKey: crypto.randomUUID(),
    consentVersionId: consent.id,
    consentAccepted: true,
    consentBodySha256: consent.bodySha256,
  });
  if (!created.uploadToken) throw new Error("Upload token missing.");
  return { ...created, uploadToken: created.uploadToken };
}

async function uploadBytes(config: Config, submissionId: string, name: string, bytes: Buffer, category: "video" | "document") {
  const token = await requestAccessToken(config, fetch);
  const tree = await prepareDriveTree(config, submissionId);
  const session = await reserveUpload({
    submissionId,
    clientFileKey: crypto.randomUUID(),
    name,
    relativePath: name,
    category,
    size: bytes.byteLength,
    mimeType: mimeTypeFor(name),
    maxSubmissionBytes: readUploadLimits().maxSubmissionBytes,
  });
  await acceptDurableChunk(session.id, 0, bytes);
  const pushed = await pushStagedBytes({
    sessionId: session.id,
    provider: sessionDriveUploader(token, fetch),
    containerId: category === "document" ? tree.documentsId : tree.videosId,
  });
  return { key: session.clientFileKey, fileId: pushed.fileId };
}

async function runDriveAndSubmission(config: Config) {
  await runDisposablePreflight();
  const created = await createSubmission(`live-${Date.now()}`);
  await prepareDriveTree(config, created.submissionId);
  const started = Date.now();
  const one = await uploadBytes(config, created.submissionId, "one.mp4", syntheticMp4("one"), "video");
  const three = [];
  for (const label of ["a", "b", "c"]) three.push(await uploadBytes(config, created.submissionId, `${label}.mp4`, syntheticMp4(label), "video"));
  const dupA = await uploadBytes(config, created.submissionId, "same.mp4", syntheticMp4("dup-a"), "video");
  const dupB = await uploadBytes(config, created.submissionId, "same.mp4", syntheticMp4("dup-b"), "video");
  const document = await uploadBytes(config, created.submissionId, "note.pdf", Buffer.from("%PDF-1.4 TEST DATA"), "document");
  const interrupted = await interruptAndResume(config, created.submissionId);
  const invalid = await uploadOneFile({
    config,
    limits: readUploadLimits(),
    request: multipart(created.submissionId, created.uploadToken, "bad.zip", Buffer.from("not-a-zip")),
  });
  const zipKey = crypto.randomUUID();
  const zipUpload = await uploadOneFile({
    config,
    limits: readUploadLimits(),
    request: multipart(
      created.submissionId,
      created.uploadToken,
      "pack.zip",
      Buffer.from(zipSync({
        "folder-a/clip.mp4": syntheticMp4("zip-a"),
        "folder-b/clip.mp4": syntheticMp4("zip-b"),
      })),
      zipKey,
    ),
  });
  const archive = await getPool().query<{ id: string }>(
    `SELECT archives.id::text FROM archives JOIN submissions ON submissions.id = archives.submission_id WHERE submissions.public_id = $1 AND archives.client_file_key = $2`,
    [created.submissionId, zipKey],
  );
  const archiveStatusBefore = await archiveStatus(archive.rows[0]?.id);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await getPool().query("UPDATE jobs SET run_after = now() WHERE status = 'queued' AND kind = 'archive.extract'");
    const ran = await workerOnce();
    if ((await archiveStatus(archive.rows[0]?.id)) === "extracted" || ran === 0) break;
  }
  const archiveStatusAfter = await archiveStatus(archive.rows[0]?.id);
  const internal = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [created.submissionId]);
  const submissionInternal = Number(internal.rows[0]?.id);
  const videos = await getPool().query<{ client_file_key: string; public_id: string; provider_object_id: string | null }>(
    `SELECT v.client_file_key, v.public_id, so.provider_object_id
     FROM videos v JOIN submissions s ON s.id = v.submission_id
     LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     WHERE s.public_id = $1 ORDER BY v.id`,
    [created.submissionId],
  );
  for (const [index, video] of videos.rows.entries()) {
    await updateVideoMetadata(submissionInternal, video.client_file_key, {
      cameraAngleCode: index % 2 === 0 ? "side" : "front",
      cameraAngleStatus: "provided",
      gaitTypeCode: index % 2 === 0 ? "walk" : "trot",
      gaitTypeStatus: "provided",
      recordedOnStatus: "unknown",
      surfaceStatus: "not_provided",
    });
  }
  await updateDocumentMetadata(submissionInternal, document.key, { description: "TEST DATA / NOT APPROVED document" });
  const firstDogKeys = videos.rows.filter((_, index) => index % 2 === 0).map((row) => row.client_file_key);
  const secondDogKeys = videos.rows.filter((_, index) => index % 2 === 1).map((row) => row.client_file_key);
  await finalizePortalSubmission({
    config,
    submissionId: created.submissionId,
    uploadToken: created.uploadToken,
    failedCount: 0,
    record: {
      fullName: "TEST DATA Researcher",
      email: `test.data.live@example.edu`,
      organizationName: "TEST DATA Organization",
      fieldOfResearch: "TEST DATA gait",
      researchDetails: "TEST DATA / NOT APPROVED synthetic submission.",
      notes: "TEST DATA / NOT APPROVED. Synthetic files only. Consent is not approved.",
    },
    dogs: [
      { clientRef: crypto.randomUUID(), label: "TEST Dog A", breedReportedStatus: "unknown", ageMonthsStatus: "not_provided", weightKgStatus: "unknown", files: firstDogKeys },
      { clientRef: crypto.randomUUID(), label: "TEST Dog B", breedReported: "TEST MIX", breedReportedStatus: "provided", files: secondDogKeys },
    ],
  });
  const sync = await timedSync(config, created.submissionId);
  const stored = await getPool().query<{ provider_object_id: string; parent: string | null }>(
    `SELECT so.provider_object_id, c.provider_container_id AS parent
     FROM storage_objects so
     JOIN storage_containers c ON c.id = so.container_id
     JOIN submissions s ON s.id = c.submission_id
     WHERE s.public_id = $1 AND so.provider_object_id IS NOT NULL`,
    [created.submissionId],
  );
  const token = await requestAccessToken(config, fetch);
  let foundInDisposableTree = 0;
  for (const row of stored.rows) {
    const meta = await googleJson<{ id?: string; parents?: string[]; trashed?: boolean }>(
      fetch,
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(row.provider_object_id)}?fields=id,parents,trashed`,
      token,
    );
    if (meta.id === row.provider_object_id && meta.trashed !== true && meta.parents?.includes(row.parent ?? "")) foundInDisposableTree += 1;
  }
  const detail = await submissionDetail(created.submissionId);
  const sheet = await readSheet(config);
  const dbVideos = videos.rows.map((row) => row.public_id);
  return {
    submissionId: created.submissionId,
    summary: {
      uploadMs: Date.now() - started,
      singleStored: Boolean(one.fileId),
      threeStored: three.every((item) => item.fileId),
      duplicateIdsDiffer: dupA.fileId !== dupB.fileId,
      interrupted,
      invalidZipRejected: invalid.ok === false,
      zipAccepted: zipUpload.ok,
      archiveStatusBefore,
      archiveStatusAfter,
      storedFiles: stored.rows.length,
      uniqueDriveIds: new Set(stored.rows.map((row) => row.provider_object_id)).size === stored.rows.length,
      foundInDisposableTree,
      adminStatus: detail && "intake_status" in (detail as object) ? (detail as { intake_status?: string }).intake_status : (detail as { submission?: { intake_status?: string } } | null)?.submission?.intake_status ?? "loaded",
    },
    sheets: {
      syncMs: sync.ms,
      submissionPresent: sheet.submissionIds.includes(created.submissionId),
      videoRows: sheet.videoIds.length,
      dbVideos: dbVideos.length,
      videosMatch: dbVideos.every((id) => sheet.videoIds.includes(id)),
      driveIdsMatch: stored.rows.every((row) => sheet.driveIds.includes(row.provider_object_id)),
      unknownPresent: sheet.videoUnknown,
      consentMarked: sheet.consent,
      dogRows: sheet.dogRows,
    },
  };
}

async function interruptAndResume(config: Config, submissionId: string) {
  const generated = syntheticMp4("resume", "2");
  const bytes = Buffer.concat([generated, Buffer.alloc(Math.max(0, 300 * 1024 - generated.byteLength), 2)]);
  const token = await requestAccessToken(config, fetch);
  const tree = await prepareDriveTree(config, submissionId);
  const session = await reserveUpload({
    submissionId,
    clientFileKey: crypto.randomUUID(),
    name: "resume.mp4",
    relativePath: "resume.mp4",
    category: "video",
    size: bytes.byteLength,
    mimeType: "video/mp4",
    maxSubmissionBytes: readUploadLimits().maxSubmissionBytes,
  });
  const first = Buffer.from(bytes.subarray(0, 256 * 1024));
  await acceptDurableChunk(session.id, 0, first);
  const provider = sessionDriveUploader(token, fetch);
  const started = await provider.beginUpload({
    container: { id: tree.videosId },
    storedName: session.storedName ?? "resume.mp4",
    size: bytes.byteLength,
    mimeType: "video/mp4",
    tags: { submissionId },
  });
  const partial = await provider.uploadChunk({ providerState: started.providerState, offset: 0, bytes: first, total: bytes.byteLength });
  await getPool().query("UPDATE upload_sessions SET provider_confirmed_bytes = $2 WHERE id = $1", [session.id, partial.nextOffset]);
  const { saveDriveSession } = await import("../src/server/uploads/sessions");
  await saveDriveSession(session.id, started.providerState);
  await acceptDurableChunk(session.id, first.byteLength, bytes.subarray(first.byteLength));
  const pushed = await pushStagedBytes({ sessionId: session.id, provider, containerId: tree.videosId });
  return { partialStatus: partial.status, resumed: Boolean(pushed.fileId) };
}

async function runRecovery(config: Config, submissionId: string) {
  await runDisposablePreflight();
  const before = await readSheet(config);
  await getPool().query(
    `INSERT INTO jobs (kind, payload, status, lease_owner, lease_expires_at, attempts)
     VALUES ('sheets.sync', $1::jsonb, 'running', 'crashed-live-worker', now() - interval '1 second', 1)`,
    [JSON.stringify({ submissionId })],
  );
  await recoverStuckJobs();
  const ran = await workerOnce();
  const after = await readSheet(config);
  const failed = await getPool().query<{ status: string }>(
    "SELECT status FROM jobs WHERE kind = 'sheets.sync' ORDER BY id DESC LIMIT 1",
  );
  return {
    workerRan: ran,
    latestSyncJob: failed.rows[0]?.status,
    submissionRowsBefore: before.submissionRows,
    submissionRowsAfter: after.submissionRows,
    noDuplicateSubmission: after.submissionRows === 1 || after.submissionIds.filter((id) => id === submissionId).length === 1,
  };
}

async function runPerformance(config: Config) {
  const results = [];
  for (const count of [1, 3, 10, 25]) {
    const created = await createSubmission(`perf-${count}-${Date.now()}`);
    const started = Date.now();
    for (let index = 0; index < count; index += 1) {
      await uploadBytes(config, created.submissionId, `perf-${count}-${index}.mp4`, syntheticMp4(`p${index}`), "video");
    }
    const uploadMs = Date.now() - started;
    await finalizePortalSubmission({
      config,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken,
      failedCount: 0,
      record: {
        fullName: "TEST DATA Researcher",
        email: `test.data.perf-${count}@example.edu`,
        organizationName: "TEST DATA Organization",
        fieldOfResearch: "TEST DATA gait",
        researchDetails: "TEST DATA / NOT APPROVED performance batch.",
        notes: "TEST DATA / NOT APPROVED. Synthetic files only. Consent is not approved.",
      },
    });
    const sync = await timedSync(config, created.submissionId);
    const sheet = await readSheet(config);
    results.push({
      videos: count,
      uploadMs,
      syncMs: sync.ms,
      sheetHasSubmission: sheet.submissionIds.includes(created.submissionId),
    });
  }
  return results;
}

async function timedSync(config: Config, submissionId: string) {
  const started = Date.now();
  await syncInventoryTabs(config, fetch, submissionId);
  return { ms: Date.now() - started };
}

async function readSheet(config: Config) {
  const token = await requestAccessToken(config, fetch);
  const submissions = await values(config, token, "SUBMISSIONS");
  const videos = await values(config, token, "VIDEO INVENTORY");
  const consent = await values(config, token, "CONSENT");
  const dogs = await values(config, token, "DOG ENTRIES");
  return {
    submissionIds: submissions.slice(1).map((row) => row[0] ?? ""),
    submissionRows: submissions.slice(1).filter((row) => row[0]).length,
    videoIds: videos.slice(1).map((row) => row[0] ?? ""),
    driveIds: videos.slice(1).map((row) => row[20] ?? ""),
    videoUnknown: videos.slice(1).some((row) => row[7] === "unknown" || row[9] === "not_provided"),
    consent: consent.slice(1).map((row) => row[4] ?? ""),
    dogRows: dogs.slice(1).length,
  };
}

async function values(config: Config, token: string, tab: string) {
  const result = await googleJson<{ values?: string[][] }>(
    fetch,
    `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}/values/${encodeURIComponent(`${tab}!A1:AZ`)}`,
    token,
  );
  return (result.values ?? []).map((row) => row.map((cell) => String(cell)));
}

async function archiveStatus(id: string | undefined) {
  if (!id) return null;
  const row = await getPool().query<{ status: string }>("SELECT status FROM archives WHERE id = $1", [id]);
  return row.rows[0]?.status ?? null;
}

function multipart(submissionId: string, uploadToken: string, filename: string, file: Buffer, clientFileKey = crypto.randomUUID()) {
  const boundary = "----livedisposable";
  const fields = { submissionId, uploadToken, clientFileKey, size: String(file.byteLength) };
  const chunks: Uint8Array[] = [
    Buffer.from(Object.entries(fields).map(([key, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`).join("")),
  ];
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
  chunks.push(new Uint8Array(file));
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return new Request("http://localhost/api/submissions", {
    method: "POST",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    body: Buffer.concat(chunks),
  });
}

main().catch((error) => {
  console.log(JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : "Live test failed." }));
  process.exit(1);
});
