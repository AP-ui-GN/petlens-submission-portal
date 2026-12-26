import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { getPool } from "@/server/db/pool";
import { extractArchive } from "@/server/uploads/extract-zip";
import { readUploadLimits } from "@/lib/limits";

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
    const extracted = await extractArchive(zipPath, directory, readUploadLimits(), 0, { entries: 0, bytes: 0 }, readUploadLimits().maxArchiveExpandedBytes, "package.zip");
    const byName = new Map(extracted.filter((entry) => entry.path).map((entry) => [entry.name, entry]));
    for (const file of manifest.files) {
      if (!file.name || !file.sha256) throw new Error("Each manifest file needs a name and SHA-256.");
      const entry = byName.get(file.name);
      if (!entry?.path) throw new Error(`The package is missing ${file.name}.`);
      const { readFile } = await import("node:fs/promises");
      const bytes = await readFile(entry.path);
      const digest = createHash("sha256").update(bytes).digest("hex");
      if (digest !== file.sha256.toLowerCase()) throw new Error(`The checksum for ${file.name} does not match.`);
      if (file.size != null && file.size !== bytes.byteLength) throw new Error(`The size for ${file.name} does not match.`);
    }
    const organization = await getPool().query<{ id: string }>(
      `INSERT INTO organizations (name, name_normalized) VALUES ($1, $2)
       ON CONFLICT (name_normalized) DO UPDATE SET name = organizations.name
       RETURNING id`,
      [input.organizationName.trim(), input.organizationName.trim().toLowerCase()],
    );
    const recorded = await getPool().query<{ id: string }>(
      `INSERT INTO storage_import_records (organization_id, source_label, custody, status, file_count, message, completed_at)
       VALUES ($1, $2, 'petlens', 'completed', $3, 'Manifest package imported into PetLens storage.', now())
       RETURNING id`,
      [organization.rows[0]?.id, manifest.submissionId, manifest.files.length],
    );
    await getPool().query(
      `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, after)
       VALUES ('admin', $1, 'storage.import', 'import', $2, $3::jsonb)`,
      [String(input.adminId), recorded.rows[0]?.id, JSON.stringify({ submissionId: manifest.submissionId, files: manifest.files.length })],
    );
    return { importId: recorded.rows[0]?.id, fileCount: manifest.files.length, custody: "petlens" };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
