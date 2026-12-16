import { closePool, getPool } from "../src/server/db/pool";

type Candidate = {
  object_id: string;
  original_filename: string;
  session_kind: string | null;
  session_submission_id: string | null;
  public_id: string | null;
  proposed_container_id: string | null;
  container_kind: string | null;
  container_submission_id: string | null;
};

const CANDIDATES = `
  SELECT objects.id AS object_id,
         objects.original_filename,
         sessions.kind AS session_kind,
         sessions.submission_id AS session_submission_id,
         submissions.public_id,
         containers.id AS proposed_container_id,
         containers.kind AS container_kind,
         containers.submission_id AS container_submission_id
  FROM storage_objects objects
  LEFT JOIN upload_sessions sessions ON sessions.storage_object_id = objects.id
  LEFT JOIN submissions ON submissions.id = sessions.submission_id
  LEFT JOIN storage_containers containers
    ON containers.submission_id = sessions.submission_id
   AND containers.kind = CASE sessions.kind
     WHEN 'document' THEN 'documents'
     WHEN 'archive' THEN 'dataset'
     WHEN 'video' THEN 'videos'
   END
  WHERE objects.container_id IS NULL
    AND objects.provider_object_id IS NOT NULL
    AND objects.status = 'stored'
`;

function expectedKind(kind: string | null) {
  if (kind === "document") return "documents";
  if (kind === "archive") return "dataset";
  if (kind === "video") return "videos";
  return "";
}

function plan(rows: Candidate[]) {
  const grouped = new Map<string, Candidate[]>();
  for (const row of rows) {
    const list = grouped.get(row.object_id) ?? [];
    list.push(row);
    grouped.set(row.object_id, list);
  }
  const proposals: Array<{
    objectId: number;
    filename: string;
    sessionKind: string;
    containerKind: string;
    containerId: number;
    submissionId: string;
  }> = [];
  const problems: Array<{ objectId: number; reason: string }> = [];
  for (const [objectId, group] of grouped) {
    const containers = [...new Set(group.map((row) => row.proposed_container_id).filter((id): id is string => Boolean(id)))];
    const sample = group[0];
    if (!sample || containers.length !== 1 || !sample.public_id || !sample.session_kind) {
      problems.push({ objectId: Number(objectId), reason: containers.length === 0 ? "no single matching container" : "more than one matching container" });
      continue;
    }
    if (group.some((row) => row.session_submission_id !== row.container_submission_id)) {
      problems.push({ objectId: Number(objectId), reason: "container belongs to a different submission" });
      continue;
    }
    const kind = expectedKind(sample.session_kind);
    if (!kind || group.some((row) => row.container_kind !== kind)) {
      problems.push({ objectId: Number(objectId), reason: "file type does not match the container" });
      continue;
    }
    proposals.push({
      objectId: Number(objectId),
      filename: sample.original_filename,
      sessionKind: sample.session_kind,
      containerKind: kind,
      containerId: Number(containers[0]),
      submissionId: sample.public_id,
    });
  }
  proposals.sort((left, right) => left.objectId - right.objectId);
  return { proposals, problems };
}

function rollbackSql(proposals: Array<{ objectId: number; containerId: number }>) {
  if (proposals.length === 0) return "";
  const pairs = proposals.map((row) => `(${row.objectId}, ${row.containerId})`).join(", ");
  return `BEGIN; UPDATE storage_objects SET container_id = NULL WHERE (id, container_id) IN (${pairs}); -- expect ${proposals.length} rows, then COMMIT or ROLLBACK`;
}

async function main() {
  const pool = getPool();
  const client = await pool.connect();
  const apply = process.env.BACKFILL_APPLY === "1";
  try {
    const preview = await client.query<Candidate>(CANDIDATES);
    const decided = plan(preview.rows);
    const protectedRows = await client.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM storage_objects WHERE container_id IS NOT NULL");
    const report = {
      mode: apply ? "apply" : "dry-run",
      matches: decided.proposals.length,
      problems: decided.problems,
      protectedNonNull: Number(protectedRows.rows[0]?.count ?? 0),
      proposals: decided.proposals,
      rollback: rollbackSql(decided.proposals),
      updated: 0,
    };
    if (!apply) {
      console.log(JSON.stringify(report));
      return;
    }
    const submission = process.env.BACKFILL_SUBMISSION?.trim();
    if (!submission) throw new Error("Set BACKFILL_SUBMISSION to the public id you approve. Nothing was changed.");
    if (decided.problems.length > 0) throw new Error("The preview is ambiguous. Nothing was changed.");
    if (decided.proposals.length === 0) throw new Error("No stored files need a container. Nothing was changed.");
    if (decided.proposals.some((row) => row.submissionId !== submission)) {
      throw new Error("The preview includes a different submission. Nothing was changed.");
    }
    await client.query("BEGIN");
    const trigger = await client.query("SELECT 1 FROM pg_proc WHERE proname = 'reject_cross_submission_container'");
    if ((trigger.rowCount ?? 0) === 0) throw new Error("Apply migration 0014 before backfilling container ids. Nothing was changed.");
    const locked = await client.query<Candidate>(`${CANDIDATES} FOR UPDATE OF objects`);
    const again = plan(locked.rows);
    if (again.problems.length > 0 || again.proposals.length !== decided.proposals.length) {
      throw new Error("The rows changed before the update. Nothing was changed.");
    }
    const updated = await client.query(
      `UPDATE storage_objects AS objects
       SET container_id = data.container_id
       FROM unnest($1::bigint[], $2::bigint[]) AS data(object_id, container_id)
       WHERE objects.id = data.object_id
         AND objects.container_id IS NULL`,
      [again.proposals.map((row) => String(row.objectId)), again.proposals.map((row) => String(row.containerId))],
    );
    if ((updated.rowCount ?? 0) !== again.proposals.length) {
      throw new Error("The update count did not match the preview. Nothing was changed.");
    }
    await client.query("COMMIT");
    console.log(JSON.stringify({ ...report, mode: "apply", updated: updated.rowCount ?? 0 }));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await closePool();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "The backfill did not run.");
  process.exit(1);
});
