import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { zipSync } from "fflate";
import { loadLocalEnv } from "../src/server/env-file";
import { runDisposablePreflight } from "../src/server/google/disposable-preflight";
import { readGoogleConfig } from "../src/server/google/config";
import { requestAccessToken } from "../src/server/google/auth";
import { createResearchSubmission, prepareDriveTree, finalizePortalSubmission } from "../src/server/services/submissions";
import { currentConsentVersion } from "../src/server/services/consent";
import { reserveUpload } from "../src/server/uploads/sessions";
import { acceptDurableChunk, pushStagedBytes } from "../src/server/uploads/staging";
import { sessionDriveUploader } from "../src/server/storage/adapters/google-drive";
import { uploadOneFile } from "../src/server/submissions";
import { workerOnce } from "../src/server/jobs/handlers";
import { getPool } from "../src/server/db/pool";
import { readUploadLimits } from "../src/lib/limits";
import { mimeTypeFor } from "../src/lib/research-files";

loadLocalEnv(".env.disposable.local");

function syntheticMp4() {
  const directory = mkdtempSync(path.join(tmpdir(), "petlens-recover-"));
  const file = path.join(directory, "clip.mp4");
  execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=15:duration=0.4", "-pix_fmt", "yuv420p", file], { stdio: "ignore" });
  return readFileSync(file);
}

function multipart(submissionId: string, uploadToken: string, name: string, bytes: Buffer) {
  const boundary = "petlensrecover";
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="submissionId"\r\n\r\n${submissionId}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="uploadToken"\r\n\r\n${uploadToken}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="clientFileKey"\r\n\r\n${crypto.randomUUID()}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="size"\r\n\r\n${bytes.byteLength}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return new Request("http://localhost/api/submissions", {
    method: "POST",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    body,
  });
}

async function main() {
  await runDisposablePreflight();
  const config = readGoogleConfig();
  if (!config) throw new Error("no config");
  const consent = await currentConsentVersion();
  if (!consent) throw new Error("consent missing");
  const created = await createResearchSubmission({
    fullName: "TEST DATA Researcher",
    email: `test.data.recover.${Date.now()}@example.edu`,
    organizationName: "TEST DATA Organization",
    fieldOfResearch: "TEST DATA gait",
    researchDetails: "TEST DATA / NOT APPROVED recovery check.",
    notes: "TEST DATA / NOT APPROVED. Synthetic files only. Consent is not approved.",
    idempotencyKey: crypto.randomUUID(),
    consentVersionId: consent.id,
    consentAccepted: true,
    consentBodySha256: consent.bodySha256,
  });
  if (!created.uploadToken) throw new Error("token missing");
  const tree = await prepareDriveTree(config, created.submissionId);
  const token = await requestAccessToken(config, fetch);
  const bytes = Buffer.concat([syntheticMp4(), Buffer.alloc(300 * 1024, 3)]);
  const session = await reserveUpload({
    submissionId: created.submissionId,
    clientFileKey: crypto.randomUUID(),
    name: "resume.mp4",
    relativePath: "resume.mp4",
    category: "video",
    size: bytes.byteLength,
    mimeType: mimeTypeFor("resume.mp4"),
    maxSubmissionBytes: readUploadLimits().maxSubmissionBytes,
  });
  await acceptDurableChunk(session.id, 0, bytes.subarray(0, 256 * 1024));
  const provider = sessionDriveUploader(token, fetch);
  const started = await provider.beginUpload({
    container: { id: tree.videosId },
    storedName: session.storedName ?? "resume.mp4",
    size: bytes.byteLength,
    mimeType: "video/mp4",
    tags: { submissionId: created.submissionId },
  });
  const first = await provider.uploadChunk({
    providerState: started.providerState,
    offset: 0,
    bytes: bytes.subarray(0, 256 * 1024),
    total: bytes.byteLength,
  });
  await acceptDurableChunk(session.id, 256 * 1024, bytes.subarray(256 * 1024));
  const resumed = await pushStagedBytes({
    sessionId: session.id,
    provider,
    containerId: tree.videosId,
  });
  const invalid = await uploadOneFile({
    config,
    limits: readUploadLimits(),
    request: multipart(created.submissionId, created.uploadToken, "bad.zip", Buffer.from("not-a-zip")),
  });
  const zipBytes = Buffer.from(zipSync({ "inside.mp4": syntheticMp4() }));
  const zip = await uploadOneFile({
    config,
    limits: readUploadLimits(),
    request: multipart(created.submissionId, created.uploadToken, "pack.zip", zipBytes),
  });
  await workerOnce();
  await workerOnce();
  const archives = await getPool().query<{ status: string }>(
    `SELECT archives.status FROM archives JOIN submissions ON submissions.id = archives.submission_id WHERE submissions.public_id = $1 ORDER BY archives.id`,
    [created.submissionId],
  );
  let finalizeBlocked = false;
  try {
    await finalizePortalSubmission({
      config,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken,
      failedCount: 0,
      record: {
        fullName: "TEST DATA Researcher",
        email: "test.data.recover@example.edu",
        organizationName: "TEST DATA Organization",
        fieldOfResearch: "TEST DATA gait",
        researchDetails: "TEST DATA",
        notes: "TEST DATA / NOT APPROVED. Synthetic files only. Consent is not approved.",
      },
    });
  } catch (error) {
    finalizeBlocked = error instanceof Error;
  }
  const videos = await getPool().query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM videos v JOIN submissions s ON s.id = v.submission_id WHERE s.public_id = $1`,
    [created.submissionId],
  );
  console.log(JSON.stringify({
    submissionId: created.submissionId,
    firstChunk: first.status,
    resumedFile: Boolean(resumed.fileId),
    invalidZipRejected: invalid.ok === false,
    validZipStored: zip.ok === true,
    archiveStatuses: archives.rows.map((row) => row.status),
    videos: videos.rows[0]?.count ?? 0,
    finalizeBlocked,
  }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "recovery failed");
  process.exit(1);
});
