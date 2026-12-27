import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { classifyDatasetFile, mimeTypeFor } from "@/lib/research-files";
import { magicByteProblem } from "@/lib/magic";
import { readUploadLimits } from "@/lib/limits";
import { getPool } from "@/server/db/pool";
import { withTransaction } from "@/server/db/tx";
import { newSecretToken } from "@/server/security/token";
import { assertStorageCapacity } from "@/server/storage/quota";
import { currentStorage } from "@/server/storage/runtime";
import { prepareSubmissionTree } from "@/server/storage/tree";
import { extractArchive, readLeadingBytes } from "@/server/uploads/extract-zip";
import { reserveUpload } from "@/server/uploads/sessions";
import { pushStagedBytes, stageLocalFile } from "@/server/uploads/staging";

type Manifest = {
  submissionId?: string;
  files?: Array<{ name?: string; sha256?: string; size?: number }>;
};

export async function importManifestPackage(input: {
  organizationName: string;
  manifestText: string;
  archiveBytes: Buffer;
  adminId: number;
}) {
  if (!input.organizationName.trim()) throw new Error("Organization is required.");
  let manifest: Manifest;
  try {
    manifest = JSON.parse(input.manifestText) as Manifest;
  } catch {
    throw new Error("The manifest is not valid JSON.");
  }
  if (!manifest.submissionId || !Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error("The manifest needs a submission id and a file list.");
  }
  const directory = await mkdtemp(path.join(tmpdir(), "petlens-import-"));
  try {
    const zipPath = path.join(directory, "package.zip");
    await writeFile(zipPath, input.archiveBytes);
    const limits = readUploadLimits();
    const extracted = await extractArchive(zipPath, directory, limits, 0, { entries: 0, bytes: 0 }, limits.maxArchiveExpandedBytes, "package.zip");
    const byName = new Map(extracted.filter((entry) => entry.path).map((entry) => [entry.name, entry]));
    const verified: Array<{ name: string; path: string; size: number; kind: "video" | "document"; sha256: string }> = [];
    let totalBytes = 0;
    for (const file of manifest.files) {
      if (!file.name || !file.sha256) throw new Error("Each manifest file needs a name and SHA-256.");
      const entry = byName.get(file.name);
      if (!entry?.path) throw new Error(`The package is missing ${file.name}.`);
      const bytes = await readFile(entry.path);
      const digest = createHash("sha256").update(bytes).digest("hex");
      if (digest !== file.sha256.toLowerCase()) throw new Error(`The checksum for ${file.name} does not match.`);
      if (file.size != null && file.size !== bytes.byteLength) throw new Error(`The size for ${file.name} does not match.`);
      const classified = classifyDatasetFile(file.name, bytes.byteLength);
      if (classified.kind === "rejected") throw new Error(classified.reason);
      const magic = magicByteProblem(file.name, await readLeadingBytes(entry.path, 64));
      if (magic) throw new Error(magic);
      verified.push({ name: file.name, path: entry.path, size: bytes.byteLength, kind: classified.kind, sha256: digest });
      totalBytes += bytes.byteLength;
    }
    await assertStorageCapacity(totalBytes);
    const created = await createInstitutionalSubmission(input.organizationName.trim(), manifest.submissionId);
    const tree = await prepareSubmissionTree(created.publicId);
    for (const file of verified) {
      const session = await reserveUpload({
        submissionId: created.publicId,
        clientFileKey: randomUUID(),
        name: file.name,
        relativePath: file.name,
        category: file.kind,
        size: file.size,
        mimeType: mimeTypeFor(file.name),
        maxSubmissionBytes: Math.max(limits.maxSubmissionBytes, totalBytes),
      });
      await stageLocalFile(session.id, file.path);
      await pushStagedBytes({
        sessionId: session.id,
        provider: currentStorage(),
        containerId: file.kind === "document" ? tree.documentsId : tree.videosId,
      });
    }
    await getPool().query(
      `UPDATE submissions
       SET intake_status = 'finalized', finalized_at = now(), collection_code = 'institutional',
           storage_custody = 'petlens', updated_at = now()
       WHERE public_id = $1`,
      [created.publicId],
    );
    const recorded = await getPool().query<{ id: string }>(
      `INSERT INTO storage_import_records (organization_id, submission_id, source_label, custody, status, file_count, message, completed_at)
       VALUES ($1, $2, $3, 'petlens', 'completed', $4, 'Manifest package imported into PetLens storage.', now())
       RETURNING id`,
      [created.organizationId, created.id, manifest.submissionId, verified.length],
    );
    await getPool().query(
      `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, after)
       VALUES ('admin', $1, 'storage.import', 'import', $2, $3::jsonb)`,
      [String(input.adminId), recorded.rows[0]?.id, JSON.stringify({ submissionId: created.publicId, sourceLabel: manifest.submissionId, files: verified.length })],
    );
    return { importId: recorded.rows[0]?.id, submissionId: created.publicId, fileCount: verified.length, custody: "petlens" };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function createInstitutionalSubmission(organizationName: string, sourceLabel: string) {
  return withTransaction(async (client) => {
    const email = `import.${organizationName.trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, ".")}@petlens.import`;
    const researcher = await client.query<{ id: string }>(
      `INSERT INTO researchers (email, full_name) VALUES ($1, $2)
       ON CONFLICT (email) DO UPDATE SET last_seen_at = now()
       RETURNING id`,
      [email, `${organizationName} import`],
    );
    const organization = await client.query<{ id: string }>(
      `INSERT INTO organizations (name, name_normalized) VALUES ($1, $2)
       ON CONFLICT (name_normalized) DO UPDATE SET name = organizations.name
       RETURNING id`,
      [organizationName, organizationName.trim().toLowerCase()],
    );
    const year = new Date().getUTCFullYear();
    await client.query(
      `INSERT INTO id_counters (counter_name, scope, last_value) VALUES ('submission', $1, 0)
       ON CONFLICT (counter_name, scope) DO NOTHING`,
      [year],
    );
    const seq = await client.query<{ last_value: string }>(
      `UPDATE id_counters SET last_value = last_value + 1
       WHERE counter_name = 'submission' AND scope = $1
       RETURNING last_value`,
      [year],
    );
    const token = newSecretToken();
    const submission = await client.query<{ id: string; public_id: string }>(
      `INSERT INTO submissions (
         year, seq_in_year, researcher_id, organization_id, idempotency_key, access_token_hash,
         field_of_research, research_details, notes, intake_status, submission_kind, collection_code, storage_custody
       ) VALUES ($1, $2, $3, $4, $5, $6, 'Institutional import', $7, $8, 'uploading', 'research', 'institutional', 'petlens')
       RETURNING id, public_id`,
      [
        year,
        Number(seq.rows[0]?.last_value ?? 1),
        researcher.rows[0]?.id,
        organization.rows[0]?.id,
        randomUUID(),
        token.hash,
        `Imported package ${sourceLabel}`,
        "Imported by an administrator after SHA-256 verification.",
      ],
    );
    const row = submission.rows[0];
    if (!row) throw new Error("The institutional submission was not saved.");
    return { id: Number(row.id), publicId: row.public_id, organizationId: Number(organization.rows[0]?.id) };
  });
}
