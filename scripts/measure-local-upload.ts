import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { migrate } from "../src/server/db/migrate";
import { getPool } from "../src/server/db/pool";
import { createResearchSubmission } from "../src/server/services/submissions";
import { currentConsentVersion } from "../src/server/services/consent";
import { reserveUpload } from "../src/server/uploads/sessions";
import { acceptDurableChunk, hashStaged } from "../src/server/uploads/staging";
import { recordChunk } from "../src/server/uploads/sessions";

process.env.PETLENS_SKIP_DRIVE = "1";

async function main() {
  await migrate();
  const directory = mkdtempSync(path.join(tmpdir(), "petlens-capacity-"));
  const file = path.join(directory, "larger.mp4");
  const source = process.env.PETLENS_CAPACITY_FILE;
  if (source) {
    execFileSync("cp", [source, file]);
  } else {
    execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30:duration=4", "-pix_fmt", "yuv420p", "-b:v", "8M", file], { stdio: "ignore" });
  }
  const bytes = readFileSync(file);
  const consent = await currentConsentVersion();
  if (!consent) throw new Error("consent missing");
  const created = await createResearchSubmission({
    fullName: "TEST DATA Researcher",
    email: `test.data.capacity.${Date.now()}@example.edu`,
    organizationName: "TEST DATA Organization",
    fieldOfResearch: "TEST DATA gait",
    researchDetails: "TEST DATA capacity check.",
    notes: "TEST DATA / NOT APPROVED. Synthetic file only.",
    idempotencyKey: crypto.randomUUID(),
    consentVersionId: consent.id,
    consentAccepted: true,
    consentBodySha256: consent.bodySha256,
  });
  const started = Date.now();
  const session = await reserveUpload({
    submissionId: created.submissionId,
    clientFileKey: crypto.randomUUID(),
    name: "larger.mp4",
    relativePath: "larger.mp4",
    category: "video",
    size: bytes.byteLength,
    mimeType: "video/mp4",
    maxSubmissionBytes: 8 * 1024 * 1024 * 1024,
  });
  const chunk = 2 * 1024 * 1024;
  for (let offset = 0; offset < bytes.byteLength; offset += chunk) {
    await acceptDurableChunk(session.id, offset, bytes.subarray(offset, Math.min(bytes.byteLength, offset + chunk)));
  }
  const staged = Date.now();
  const sha = await hashStaged(session.id);
  await recordChunk(session.id, bytes.byteLength, `local-${session.id}`, sha ?? undefined);
  const stored = await getPool().query<{ size_bytes: string; sha256: Buffer | null }>(
    "SELECT size_bytes::text, sha256 FROM storage_objects WHERE id = (SELECT storage_object_id FROM upload_sessions WHERE id = $1)",
    [session.id],
  );
  const sourceHash = createHash("sha256").update(bytes).digest("hex");
  const storedHash = stored.rows[0]?.sha256 ? Buffer.from(stored.rows[0].sha256).toString("hex") : "";
  console.log(JSON.stringify({
    bytes: statSync(file).size,
    stageMs: staged - started,
    storeMs: Date.now() - staged,
    hashMatches: storedHash === sourceHash,
    sizeMatches: Number(stored.rows[0]?.size_bytes) === bytes.byteLength,
    heapMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
  }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "capacity check failed");
  process.exit(1);
});
