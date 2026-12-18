import type { PoolClient } from "pg";
import { isSubmissionPublicId, isUuid } from "@/lib/ids";
import { getPool } from "@/server/db/pool";
import { withTransaction } from "@/server/db/tx";
import type { GoogleConfig } from "@/server/google/config";
import { assertPetLensAccount, requestAccessToken } from "@/server/google/auth";
import { SubmissionNotSaved } from "@/server/google/errors";
import { submissionRow, upsertSubmissionRow } from "@/server/google/submit";
import { ensureSubmissionTree, findSubmissionFolder } from "@/server/storage/adapters/google-drive";
import { currentConsentVersion, productionIntakeBlock } from "@/server/services/consent";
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
      const existing = await getPool().query<{ public_id: string }>(
        "SELECT public_id FROM submissions WHERE idempotency_key = $1",
        [input.idempotencyKey],
      );
      const publicId = existing.rows[0]?.public_id;
      if (publicId) return { submissionId: publicId, uploadToken: null as string | null, alreadyExisted: true };
    }
    throw error;
  }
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
    return { submissionId: existing.rows[0].public_id, uploadToken: null as string | null, alreadyExisted: true };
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
     ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, last_seen_at = now()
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
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, after)
     VALUES ('researcher', $1, 'submission.create', 'submission', $2, $3::jsonb)`,
    [input.email, submission.public_id, JSON.stringify({ consentVersionId: input.consentVersionId })],
  );
  return { submissionId: submission.public_id, internalId: Number(submission.id), uploadToken: issued.token, alreadyExisted: false };
}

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
  if (input.dogs) await applyDogPlan(access.id, input.dogs);
  const existing = await getPool().query<{ intake_status: string; is_partial: boolean }>(
    "SELECT intake_status, is_partial FROM submissions WHERE id = $1",
    [access.id],
  );
  const counts = await getPool().query<{ videos: string; documents: string; archives: string; drive_files: string }>(
    `SELECT
       (SELECT COUNT(*) FROM videos WHERE submission_id = $1 AND deleted_at IS NULL)::text AS videos,
       (SELECT COUNT(*) FROM documents WHERE submission_id = $1 AND deleted_at IS NULL)::text AS documents,
       (SELECT COUNT(*) FROM archives WHERE submission_id = $1)::text AS archives,
       (SELECT COUNT(*) FROM storage_objects so JOIN storage_containers c ON c.id = so.container_id
         WHERE c.submission_id = $1 AND so.provider_object_id IS NOT NULL AND so.provider_object_id NOT LIKE 'local-%')::text AS drive_files`,
    [access.id],
  );
  const videoCount = Number(counts.rows[0]?.videos ?? 0);
  const documentCount = Number(counts.rows[0]?.documents ?? 0);
  const archiveCount = Number(counts.rows[0]?.archives ?? 0);
  const storedInDrive = Number(counts.rows[0]?.drive_files ?? 0) > 0;
  const receipt = {
    videoCount,
    documentCount,
    archiveCount,
    storedInDrive,
    failedCount: input.failedCount,
    organizationName: input.record.organizationName,
  };
  if (existing.rows[0]?.intake_status === "finalized") {
    return { submissionId: input.submissionId, partial: existing.rows[0].is_partial, syncPending: false, alreadyFinalized: true, ...receipt };
  }
  const stored = await getPool().query<{ stored: string }>(
    "SELECT COUNT(*)::text AS stored FROM upload_sessions WHERE submission_id = $1 AND status = 'completed'",
    [access.id],
  );
  if (Number(stored.rows[0]?.stored ?? 0) === 0) throw new SubmissionNotSaved("Nothing was saved.");
  const folder = await getPool().query<{ provider_container_id: string }>(
    "SELECT provider_container_id FROM storage_containers WHERE submission_id = $1 AND kind = 'root'",
    [access.id],
  );
  const partial = input.failedCount > 0;
  let syncPending = false;
  if (input.config) {
    try {
      const token = await requestAccessToken(input.config, input.fetchImpl ?? fetch);
      const fileIds = (
        await getPool().query<{ provider_object_id: string }>(
          `SELECT provider_object_id FROM storage_objects so
           JOIN storage_containers c ON c.id = so.container_id
           WHERE c.submission_id = $1 AND so.provider_object_id IS NOT NULL`,
          [access.id],
        )
      ).rows.map((row) => row.provider_object_id);
      await upsertSubmissionRow(
        token,
        input.config.sheetId,
        submissionRow({
          submissionId: input.submissionId,
          record: input.record,
          videoCount,
          documentCount,
          folderId: folder.rows[0]?.provider_container_id ?? "",
          fileIds,
          date: (input.now ?? new Date()).toISOString(),
          status: partial ? "Partial" : "Received",
        }),
        input.fetchImpl ?? fetch,
      );
      await getPool().query(
        `INSERT INTO sheet_sync_state (entity_type, entity_id, tab, status, synced_version, last_synced_at)
         VALUES ('submission', $1, 'SUBMISSIONS', 'synced', 1, now())
         ON CONFLICT (entity_type, entity_id, tab)
         DO UPDATE SET status = 'synced', synced_version = sheet_sync_state.desired_version, last_synced_at = now(), last_error = NULL`,
        [access.id],
      );
    } catch (error) {
      syncPending = true;
      await getPool().query(
        `INSERT INTO sheet_sync_state (entity_type, entity_id, tab, status, last_error, next_attempt_at)
         VALUES ('submission', $1, 'SUBMISSIONS', 'failed', $2, now())
         ON CONFLICT (entity_type, entity_id, tab)
         DO UPDATE SET status = 'failed', attempts = sheet_sync_state.attempts + 1, last_error = EXCLUDED.last_error, next_attempt_at = now()`,
        [access.id, error instanceof Error ? error.message : "Sheets sync failed"],
      );
      await getPool().query(
        `INSERT INTO jobs (kind, payload, run_after) VALUES ('sheets.sync', $1::jsonb, now())`,
        [JSON.stringify({ submissionId: input.submissionId })],
      );
    }
  } else {
    syncPending = true;
  }
  await getPool().query(
    `UPDATE submissions SET intake_status = 'finalized', is_partial = $2, finalized_at = COALESCE(finalized_at, now()) WHERE id = $1`,
    [access.id, partial],
  );
  return { submissionId: input.submissionId, partial, syncPending, alreadyFinalized: false, ...receipt };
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
