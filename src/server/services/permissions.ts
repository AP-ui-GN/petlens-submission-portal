import { getMigratePool, getPool } from "@/server/db/pool";

export type PermissionDisposition = "granted" | "denied" | "limited";

export type PermissionInstall = {
  example?: boolean;
  code?: string;
  label?: string;
  description?: string;
  disposition?: string;
};

const DISPOSITIONS = new Set<PermissionDisposition>(["granted", "denied", "limited"]);

export function permissionInstallProblem(input: PermissionInstall) {
  if (input.example === true) return "The example permission file cannot be inserted.";
  const code = input.code?.trim() ?? "";
  const label = input.label?.trim() ?? "";
  const description = input.description?.trim() ?? "";
  const disposition = input.disposition;
  if (!/^[a-z0-9_-]{2,40}$/.test(code)) return "The permission code is missing or not usable.";
  if (/^(placeholder|example)/i.test(code)) return "That permission code cannot be inserted.";
  if (!label) return "The permission file needs a label.";
  if (description.length < 8) return "The permission file needs a description.";
  if (!disposition || !DISPOSITIONS.has(disposition as PermissionDisposition)) {
    return "The disposition must be granted, denied, or limited.";
  }
  return null;
}

export async function permissionsConfigured() {
  const result = await getPool().query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM usage_permission_types
     WHERE is_active
       AND disposition IN ('granted', 'denied', 'limited')
       AND code !~* '^(placeholder|example)'`,
  );
  return Number(result.rows[0]?.count ?? 0) > 0;
}

export async function insertPermissionType(input: PermissionInstall) {
  const problem = permissionInstallProblem(input);
  if (problem) throw new Error(problem);
  const code = input.code?.trim() ?? "";
  const disposition = input.disposition as PermissionDisposition;
  const client = await getMigratePool().connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query("SELECT code FROM usage_permission_types WHERE code = $1", [code]);
    if ((existing.rowCount ?? 0) > 0) throw new Error("That permission code already exists. Nothing was changed.");
    await client.query(
      `INSERT INTO usage_permission_types (code, label, description, allows_dataset_access, disposition)
       VALUES ($1, $2, $3, $4, $5)`,
      [code, input.label?.trim(), input.description?.trim(), disposition === "granted", disposition],
    );
    await client.query("COMMIT");
    return { code, disposition, allowsDatasetAccess: disposition === "granted" };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function setVideoUsagePermission(videoId: number, code: string, actor: string) {
  const video = await getPool().query<{ usage_permission_code: string | null; usage_permission_status: string; submission_id: string }>(
    "SELECT usage_permission_code, usage_permission_status, submission_id::text FROM videos WHERE id = $1",
    [videoId],
  );
  const current = video.rows[0];
  if (!current) throw new Error("The video was not found.");
  const configured = await getPool().query<{ disposition: string; is_active: boolean }>(
    "SELECT disposition, is_active FROM usage_permission_types WHERE code = $1",
    [code],
  );
  const type = configured.rows[0];
  if (!type || !type.is_active || !DISPOSITIONS.has(type.disposition as PermissionDisposition) || /^(placeholder|example)/i.test(code)) {
    throw new Error("That permission code is not configured.");
  }
  await getPool().query(
    `UPDATE videos
     SET usage_permission_code = $2, usage_permission_status = 'provided', updated_at = now()
     WHERE id = $1`,
    [videoId, code],
  );
  await getPool().query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, before, after)
     VALUES ('admin', $1, 'video.permission', 'video', $2, $3::jsonb, $4::jsonb)`,
    [
      actor,
      String(videoId),
      JSON.stringify({ code: current.usage_permission_code, status: current.usage_permission_status }),
      JSON.stringify({ code, status: "provided", disposition: type.disposition }),
    ],
  );
  return { code, disposition: type.disposition as PermissionDisposition, allowsDatasetAccess: type.disposition === "granted" };
}
