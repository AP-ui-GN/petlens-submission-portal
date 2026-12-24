import type { PoolClient } from "pg";
import { isSubmissionPublicId, isUuid } from "@/lib/ids";
import { getPool } from "@/server/db/pool";
import { withTransaction } from "@/server/db/tx";
import type { GoogleConfig } from "@/server/google/config";
import { assertPetLensAccount, requestAccessToken } from "@/server/google/auth";
import { SubmissionNotSaved } from "@/server/google/errors";
import { ensureSubmissionTree, findSubmissionFolder } from "@/server/storage/adapters/google-drive";
import { currentConsentVersion, productionIntakeBlock } from "@/server/services/consent";
import { enqueueSheetSync, markSubmissionSyncPending, recordUnprovidedPermissions } from "@/server/google/sync-queue";
import { applyDogPlan, type DogPlan } from "@/server/services/identity";
import { hashToken, newSecretToken, tokenMatches } from "@/server/security/token";

const DAILY_LIMIT = Number(process.env.UPLOAD_MAX_DAILY_BYTES ?? 750 * 1024 * 1024 * 1024);
const EMAIL_LIMIT = Number(process.env.PETLENS_MAX_SUBMISSIONS_PER_EMAIL_PER_DAY ?? 20);

export type CreateInput = {
  fullName: string;
  email: string;
  organizationName: string;
  fieldOfResearch: string;
  researchDetails: string;
  notes: string;
  idempotencyKey: string;
  consentVersionId: number;
  consentAccepted: boolean;
  consentBodySha256: string;
};

export async function createResearchSubmission(input: CreateInput) {
  if (!isUuid(input.idempotencyKey)) throw new SubmissionNotSaved("The submission could not be started. Nothing was saved.");
  if (input.consentAccepted !== true) throw new SubmissionNotSaved("Consent is required. Nothing was saved.");
  const consent = await currentConsentVersion();
  if (!consent || consent.id !== input.consentVersionId) {
    throw new SubmissionNotSaved("Consent is required. Nothing was saved.");
  }
  if (input.consentBodySha256.toLowerCase() !== consent.bodySha256.toLowerCase()) {
    throw new SubmissionNotSaved("Consent is required. Nothing was saved.");
  }
  const intakeBlock = await productionIntakeBlock();
  if (intakeBlock) throw new SubmissionNotSaved(intakeBlock);
  try {
    return await withTransaction((client) => insertSubmission(client, input, consent.bodyText));
  } catch (error) {
    if (isUniqueViolation(error)) {
      const resumed = await withTransaction((client) => resumeExistingSubmission(client, input));
      if (resumed) return resumed;
    }
    throw error;
  }
}

async function resumeExistingSubmission(client: PoolClient, input: CreateInput) {
  const existing = await client.query<{ public_id: string; intake_status: string; email: string }>(
    `SELECT s.public_id, s.intake_status, r.email::text AS email
     FROM submissions s
     JOIN researchers r ON r.id = s.researcher_id
     WHERE s.idempotency_key = $1
     FOR UPDATE OF s`,
    [input.idempotencyKey],
  );
  const row = existing.rows[0];
  if (!row) return null;
  const sameResearcher = row.email.trim().toLowerCase() === input.email.trim().toLowerCase();
  const mutable = row.intake_status === "draft" || row.intake_status === "uploading";
  if (!sameResearcher || !mutable) {
    return { submissionId: row.public_id, uploadToken: null as string | null, alreadyExisted: true };
  }
  const issued = newSecretToken();
  await client.query("UPDATE submissions SET access_token_hash = $2, updated_at = now() WHERE public_id = $1", [
    row.public_id,
    issued.hash,
  ]);
  await client.query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, after)
     VALUES ('researcher', $1, 'submission.token_reissue', 'submission', $2, $3::jsonb)`,
    [input.email, row.public_id, JSON.stringify({ reason: "create_repeated" })],
  );
  return { submissionId: row.public_id, uploadToken: issued.token, alreadyExisted: true };
}

async function insertSubmission(
  client: PoolClient,
  input: CreateInput,
  bodyText: string,
) {
  const existing = await client.query<{ public_id: string }>("SELECT public_id FROM submissions WHERE idempotency_key = $1", [
    input.idempotencyKey,
  ]);
  if (existing.rows[0]) {
    const resumed = await resumeExistingSubmission(client, input);
    if (resumed) return resumed;
  }
  const recent = await client.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM submissions s JOIN researchers r ON r.id = s.researcher_id
     WHERE r.email = $1 AND s.created_at > now() - interval '1 day'`,
    [input.email],
  );
  if (Number(recent.rows[0]?.count ?? 0) >= EMAIL_LIMIT) {
    throw new SubmissionNotSaved("Too many submissions from this email today. Nothing was saved.");
  }
  const researcher = await client.query<{ id: string }>(
    `INSERT INTO researchers (email, full_name) VALUES ($1, $2)
     ON CONFLICT (email) DO UPDATE SET last_seen_at = now()
     RETURNING id`,
    [input.email, input.fullName],
  );
  const organization = await client.query<{ id: string }>(
    `INSERT INTO organizations (name, name_normalized) VALUES ($1, $2)
     ON CONFLICT (name_normalized) DO UPDATE SET name = organizations.name
     RETURNING id`,
    [input.organizationName, input.organizationName.trim().toLowerCase()],
  );
  const year = new Date().getUTCFullYear();
  await client.query(
    `INSERT INTO id_counters (counter_name, scope, last_value) VALUES ('submission', $1, 0)
     ON CONFLICT (counter_name, scope) DO NOTHING`,
    [year],
  );
  const counter = await client.query<{ last_value: string }>(
    `UPDATE id_counters SET last_value = last_value + 1
     WHERE counter_name = 'submission' AND scope = $1
     RETURNING last_value`,
    [year],
  );
  const issued = newSecretToken();
  const version = await client.query<{ body_sha256: Buffer }>("SELECT body_sha256 FROM consent_versions WHERE id = $1", [
    input.consentVersionId,
  ]);
  const inserted = await client.query<{ id: string; public_id: string }>(
    `INSERT INTO submissions (
       year, seq_in_year, researcher_id, organization_id, idempotency_key, access_token_hash,
       field_of_research, research_details, notes
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, public_id`,
    [
      year,
      Number(counter.rows[0]?.last_value),
      researcher.rows[0]?.id,
      organization.rows[0]?.id,
      input.idempotencyKey,
      issued.hash,
      input.fieldOfResearch,
      input.researchDetails,
      input.notes,
    ],
  );
  const submission = inserted.rows[0];
  if (!submission) throw new SubmissionNotSaved("The submission was not saved.");
  await client.query(
    `INSERT INTO consent_records (submission_id, consent_version_id, accepted_name, accepted_email, body_sha256, client_context)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [
      submission.id,
      input.consentVersionId,
      input.fullName,
      input.email,
      version.rows[0]?.body_sha256,
      JSON.stringify({ bodySha256Matches: true, bodyLength: bodyText.length }),
    ],
  );
  await client.query(
    `INSERT INTO submission_permission_answers (submission_id, permission_key, status)
     SELECT $1, permission_key, 'not_provided'
     FROM (VALUES ('research'), ('ai_development'), ('ai_training'), ('testing'), ('publication')) AS keys(permission_key)`,
    [submission.id],
  );
  await client.query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, after)
     VALUES ('researcher', $1, 'submission.create', 'submission', $2, $3::jsonb)`,
    [input.email, submission.public_id, JSON.stringify({ consentVersionId: input.consentVersionId })],
  );
  return { submissionId: submission.public_id, internalId: Number(submission.id), uploadToken: issued.token, alreadyExisted: false };
}

export const FINALIZED_MUTATION_MESSAGE = "This submission is finalized. Nothing was changed.";

export async function authorizeSubmission(publicId: string, uploadToken: string) {
  if (!isSubmissionPublicId(publicId) || !uploadToken) return null;
  const result = await getPool().query<{ id: string; access_token_hash: Buffer; intake_status: string }>(
    "SELECT id, access_token_hash, intake_status FROM submissions WHERE public_id = $1",
    [publicId],
  );
  const row = result.rows[0];
  if (!row || !tokenMatches(row.access_token_hash, uploadToken)) return null;
  return { id: Number(row.id), intakeStatus: row.intake_status };
}

export async function authorizeMutableSubmission(publicId: string, uploadToken: string) {
  const access = await authorizeSubmission(publicId, uploadToken);
  if (!access) return null;
  if (access.intakeStatus === "finalized") {
    throw new SubmissionNotSaved(FINALIZED_MUTATION_MESSAGE);
  }
  return access;
}

export async function rememberContainers(
  submissionId: string,
  tree: { rootId: string; videosId: string; datasetId: string; documentsId: string },
) {
  const submission = await getPool().query<{ id: string }>("SELECT id FROM submissions WHERE public_id = $1", [submissionId]);
  const id = submission.rows[0]?.id;
  if (!id) return;
  const kinds = [
    ["root", tree.rootId, submissionId],
    ["videos", tree.videosId, `${submissionId}/Videos`],
    ["dataset", tree.datasetId, `${submissionId}/Dataset`],
    ["documents", tree.documentsId, `${submissionId}/Documents`],
  ] as const;
  for (const [kind, providerId, displayPath] of kinds) {
    await getPool().query(
      `INSERT INTO storage_containers (submission_id, kind, provider, provider_container_id, display_path)
       VALUES ($1, $2, 'gdrive', $3, $4)
       ON CONFLICT (submission_id, kind) DO UPDATE SET provider_container_id = EXCLUDED.provider_container_id`,
      [id, kind, providerId, displayPath],
    );
  }
}

export async function prepareDriveTree(config: GoogleConfig, submissionId: string, fetchImpl: typeof fetch = fetch) {
  const token = await requestAccessToken(config, fetchImpl);
  await assertPetLensAccount(token, fetchImpl);
  const existingId = await findSubmissionFolder(token, submissionId, fetchImpl);
  const owned = await getPool().query<{ provider_container_id: string }>(
    `SELECT c.provider_container_id
     FROM storage_containers c
     JOIN submissions s ON s.id = c.submission_id
     WHERE s.public_id = $1 AND c.kind = 'root'`,
    [submissionId],
  );
  const ownedId = owned.rows[0]?.provider_container_id ?? "";
  if (existingId && existingId !== ownedId) {
    throw new SubmissionNotSaved("A Drive folder with this submission id already exists. Nothing was saved.");
  }
  const tree = await ensureSubmissionTree(token, submissionId, fetchImpl);
  await rememberContainers(submissionId, tree);
  return tree;
}

export async function finalizePortalSubmission(input: {
  config: GoogleConfig | null;
  submissionId: string;
  uploadToken: string;
  failedCount: number;
  record: {
    fullName: string;
    email: string;
    organizationName: string;
    fieldOfResearch: string;
    researchDetails: string;
    notes: string;
  };
  dogs?: DogPlan[];
  fetchImpl?: typeof fetch;
  now?: Date;
}) {
  const access = await authorizeSubmission(input.submissionId, input.uploadToken);
  if (!access) throw new SubmissionNotSaved("The submission id is missing. Nothing was saved.");
  const existing = await getPool().query<{ intake_status: string; is_partial: boolean }>(
    "SELECT intake_status, is_partial FROM submissions WHERE id = $1",
    [access.id],
  );
  const counts = await getPool().query<{ videos: string; documents: string; archives: string; drive_files: string }>(
    `SELECT
       (SELECT COUNT(*) FROM videos v JOIN storage_objects so ON so.id = v.storage_object_id
         WHERE v.submission_id = $1 AND v.deleted_at IS NULL AND so.status IN ('stored', 'verified'))::text AS videos,
       (SELECT COUNT(*) FROM documents d JOIN storage_objects so ON so.id = d.storage_object_id
         WHERE d.submission_id = $1 AND d.deleted_at IS NULL AND so.status IN ('stored', 'verified'))::text AS documents,
       (SELECT COUNT(*) FROM archives WHERE submission_id = $1)::text AS archives,
       (SELECT COUNT(*) FROM storage_objects so JOIN storage_containers c ON c.id = so.container_id
         WHERE c.submission_id = $1 AND so.provider_object_id IS NOT NULL AND so.provider_object_id NOT LIKE 'local-%')::text AS drive_files`,
    [access.id],
  );
  const videoCount = Number(counts.rows[0]?.videos ?? 0);
  const documentCount = Number(counts.rows[0]?.documents ?? 0);
  const archiveCount = Number(counts.rows[0]?.archives ?? 0);
  const storedInDrive = Number(counts.rows[0]?.drive_files ?? 0) > 0;
  const failedUploads = await getPool().query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM upload_sessions
     WHERE submission_id = $1 AND status IN ('failed', 'aborted', 'expired')`,
    [access.id],
  );
  const failedCount = Math.max(input.failedCount, Number(failedUploads.rows[0]?.count ?? 0));
  const receipt = {
    videoCount,
    documentCount,
    archiveCount,
    storedInDrive,
    failedCount,
    organizationName: input.record.organizationName,
  };
  if (existing.rows[0]?.intake_status === "finalized") {
    const pending = await getPool().query<{ status: string }>(
      `SELECT status FROM sheet_sync_state WHERE entity_type = 'submission' AND entity_id = $1 AND tab = 'SUBMISSIONS'`,
      [access.id],
    );
    const syncPending = pending.rows[0]?.status !== "synced";
    if (syncPending) await enqueueSheetSync(input.submissionId);
    return { submissionId: input.submissionId, partial: existing.rows[0].is_partial, syncPending, alreadyFinalized: true, ...receipt };
  }
  const stored = await getPool().query<{ stored: string }>(
    "SELECT COUNT(*)::text AS stored FROM upload_sessions WHERE submission_id = $1 AND status = 'completed'",
    [access.id],
  );
  if (Number(stored.rows[0]?.stored ?? 0) === 0) throw new SubmissionNotSaved("Nothing was saved.");
  const pendingArchive = await getPool().query<{ status: string }>(
    "SELECT status FROM archives WHERE submission_id = $1 AND status NOT IN ('extracted', 'rejected')",
    [access.id],
  );
  if (pendingArchive.rowCount) throw new SubmissionNotSaved("Archive extraction is not finished. Nothing was changed.");
  const partial = failedCount > 0;
  await withTransaction(async (client) => {
    const locked = await client.query<{ intake_status: string }>(
      "SELECT intake_status FROM submissions WHERE id = $1 FOR UPDATE",
      [access.id],
    );
    if (locked.rows[0]?.intake_status === "finalized") return;
    await persistOpenSubmissionRecord(client, access.id, input.record);
    const openUpload = await client.query<{ id: string; planned_size: string }>(
      `SELECT id, planned_size::text FROM upload_sessions
       WHERE submission_id = $1 AND status IN ('reserved', 'uploading', 'finalizing')
       FOR UPDATE`,
      [access.id],
    );
    if (openUpload.rowCount && !partial) {
      throw new SubmissionNotSaved("An upload is still in progress. Nothing was changed.");
    }
    for (const session of openUpload.rows) {
      await client.query("UPDATE upload_sessions SET status = 'aborted', updated_at = now() WHERE id = $1", [session.id]);
      await client.query(
        "UPDATE submissions SET reserved_bytes = GREATEST(reserved_bytes - $2, 0) WHERE id = $1",
        [access.id, Number(session.planned_size)],
      );
    }
    const incomplete = await client.query(
      `SELECT 1 FROM upload_sessions
       WHERE submission_id = $1 AND status IN ('failed', 'aborted', 'expired')
       LIMIT 1`,
      [access.id],
    );
    if (input.dogs) await applyDogPlan(access.id, input.dogs, client);
    await recordUnprovidedPermissions(access.id, client);
    await client.query(
      `UPDATE submissions SET intake_status = 'finalized', is_partial = $2, finalized_at = COALESCE(finalized_at, now()) WHERE id = $1`,
      [access.id, partial || Boolean(incomplete.rowCount)],
    );
    await markSubmissionSyncPending(access.id, client);
    await enqueueSheetSync(input.submissionId, client);
    await client.query(
      `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, after)
       VALUES ('researcher', $1, 'submission.finalize', 'submission', $2, $3::jsonb)`,
      [input.submissionId, input.submissionId, JSON.stringify({ partial })],
    );
  });
  return { submissionId: input.submissionId, partial, syncPending: true, alreadyFinalized: false, ...receipt };
}

async function persistOpenSubmissionRecord(
  client: PoolClient,
  submissionId: number,
  record: {
    fullName: string;
    email: string;
    organizationName: string;
    fieldOfResearch: string;
    researchDetails: string;
    notes: string;
  },
) {
  const consent = await client.query<{ accepted_email: string }>(
    "SELECT accepted_email::text AS accepted_email FROM consent_records WHERE submission_id = $1",
    [submissionId],
  );
  const acceptedEmail = consent.rows[0]?.accepted_email?.trim().toLowerCase() ?? "";
  if (!acceptedEmail || acceptedEmail !== record.email.trim().toLowerCase()) {
    throw new SubmissionNotSaved("The email must match the consent record. Nothing was changed.");
  }
  const organization = await client.query<{ id: string }>(
    `INSERT INTO organizations (name, name_normalized) VALUES ($1, $2)
     ON CONFLICT (name_normalized) DO UPDATE SET name = organizations.name
     RETURNING id`,
    [record.organizationName, record.organizationName.trim().toLowerCase()],
  );
  await client.query(
    `UPDATE submissions
     SET organization_id = $2, field_of_research = $3, research_details = $4, notes = $5, updated_at = now()
     WHERE id = $1 AND intake_status <> 'finalized'`,
    [submissionId, organization.rows[0]?.id, record.fieldOfResearch, record.researchDetails, record.notes],
  );
}

export function dailyByteLimit() {
  return DAILY_LIMIT;
}

export function hashUploadToken(token: string) {
  return hashToken(token);
}

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}
