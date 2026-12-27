import { randomUUID } from "node:crypto";
import { getPool } from "@/server/db/pool";
import { withTransaction } from "@/server/db/tx";
import { newSecretToken, tokenMatches } from "@/server/security/token";
import { prepareSubmissionTree } from "@/server/storage/tree";
import { reserveUpload } from "@/server/uploads/sessions";
import { acceptDurableChunk, pushStagedBytes } from "@/server/uploads/staging";
import { currentStorage } from "@/server/storage/runtime";
import { assertStorageCapacity } from "@/server/storage/quota";
import { classifyDatasetFile, mimeTypeFor } from "@/lib/research-files";
import { magicByteProblem } from "@/lib/magic";

const CATEGORIES = new Set(["walking_gait", "running_movement", "mobility_observation", "other_video"]);

export type OwnerDraftInput = {
  fullName: string;
  email: string;
  dogName: string;
  breed: string;
  age: string;
  weight: string;
  category: string;
  movement: string;
  surface: string;
  cameraAngle: string;
  recordedOn: string;
  slowMotion: string;
  observations: string;
};

export async function createOwnerDraft(input: OwnerDraftInput) {
  if (!input.fullName.trim() || !input.email.includes("@") || !input.dogName.trim()) {
    throw new Error("Name, email, and the dog's name are required.");
  }
  if (!CATEGORIES.has(input.category)) throw new Error("Choose a submission type.");

  const created = await withTransaction(async (client) => {
    const researcher = await client.query<{ id: string }>(
      `INSERT INTO researchers (email, full_name) VALUES ($1, $2)
       ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, last_seen_at = now()
       RETURNING id`,
      [input.email.trim().toLowerCase(), input.fullName.trim()],
    );
    const organization = await client.query<{ id: string }>(
      `INSERT INTO organizations (name, name_normalized) VALUES ('Dog owner', 'dog owner')
       ON CONFLICT (name_normalized) DO UPDATE SET name = organizations.name
       RETURNING id`,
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
         field_of_research, research_details, notes, intake_status, submission_kind, owner_category, collection_code
       ) VALUES ($1, $2, $3, $4, $5, $6, 'Dog owner submission', $7, $8, 'uploading', 'owner', $9, 'owner')
       RETURNING id, public_id`,
      [
        year,
        Number(seq.rows[0]?.last_value ?? 1),
        researcher.rows[0]?.id,
        organization.rows[0]?.id,
        randomUUID(),
        token.hash,
        input.dogName.trim(),
        input.observations.trim(),
        input.category,
      ],
    );
    await client.query(
      `INSERT INTO owner_submission_details (
         submission_id, dog_name, breed, breed_status, age_text, age_status, weight_text, weight_status,
         movement, movement_status, surface, surface_status, camera_angle, camera_angle_status,
         recorded_on, recorded_on_status, slow_motion, slow_motion_status, observations
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [
        submission.rows[0]?.id,
        input.dogName.trim(),
        input.breed.trim() || null,
        statusOf(input.breed),
        input.age.trim() || null,
        statusOf(input.age),
        input.weight.trim() || null,
        statusOf(input.weight),
        input.movement || null,
        statusOf(input.movement),
        input.surface || null,
        statusOf(input.surface),
        input.cameraAngle || null,
        statusOf(input.cameraAngle),
        input.recordedOn || null,
        statusOf(input.recordedOn),
        input.slowMotion || null,
        statusOf(input.slowMotion),
        input.observations.trim(),
      ],
    );
    return { id: Number(submission.rows[0]?.id), publicId: submission.rows[0]?.public_id ?? "", uploadToken: token.token };
  });

  await prepareSubmissionTree(created.publicId);
  return { submissionId: created.publicId, uploadToken: created.uploadToken };
}

export async function createOwnerSubmission(input: OwnerDraftInput & { videos: File[] }) {
  if (input.videos.length === 0) throw new Error("Add at least one video.");
  const total = input.videos.reduce((sum, file) => sum + file.size, 0);
  await assertStorageCapacity(total);
  const draft = await createOwnerDraft(input);
  const submission = await getPool().query<{ id: string }>("SELECT id FROM submissions WHERE public_id = $1", [draft.submissionId]);
  const container = await getPool().query<{ provider_container_id: string }>(
    "SELECT provider_container_id FROM storage_containers WHERE submission_id = $1 AND kind = 'videos'",
    [submission.rows[0]?.id],
  );
  const videosId = container.rows[0]?.provider_container_id;
  if (!videosId) throw new Error("The submission folder is missing.");

  for (const file of input.videos) {
    const classified = classifyDatasetFile(file.name, file.size);
    if (classified.kind !== "video") throw new Error(classified.kind === "rejected" ? classified.reason : "Owner submissions accept videos only.");
    const leading = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    const magic = magicByteProblem(file.name, leading);
    if (magic) throw new Error(magic);
    const session = await reserveUpload({
      submissionId: draft.submissionId,
      clientFileKey: randomUUID(),
      name: file.name,
      relativePath: file.name,
      category: "video",
      size: file.size,
      mimeType: file.type || mimeTypeFor(file.name),
      maxSubmissionBytes: Math.max(total, file.size),
    });
    const reader = file.stream().getReader();
    let offset = 0;
    while (true) {
      const piece = await reader.read();
      if (piece.done) break;
      const bytes = Buffer.from(piece.value);
      await acceptDurableChunk(session.id, offset, bytes);
      offset += bytes.byteLength;
    }
    await pushStagedBytes({ sessionId: session.id, provider: currentStorage(), containerId: videosId });
  }

  await finalizeOwnerSubmission({ submissionId: draft.submissionId, uploadToken: draft.uploadToken });
  return { submissionId: draft.submissionId, uploadToken: draft.uploadToken };
}

export async function finalizeOwnerSubmission(input: { submissionId: string; uploadToken: string }) {
  const row = await getPool().query<{ id: string; access_token_hash: Buffer; intake_status: string }>(
    "SELECT id, access_token_hash, intake_status FROM submissions WHERE public_id = $1 AND submission_kind = 'owner'",
    [input.submissionId],
  );
  const submission = row.rows[0];
  if (!submission || !tokenMatches(submission.access_token_hash, input.uploadToken)) {
    throw new Error("The submission was not found.");
  }
  const stored = await getPool().query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM videos v
     JOIN storage_objects so ON so.id = v.storage_object_id
     WHERE v.submission_id = $1 AND so.status IN ('stored', 'verified')`,
    [submission.id],
  );
  if (Number(stored.rows[0]?.count ?? 0) === 0) throw new Error("Add at least one stored video before finishing.");
  await getPool().query(
    "UPDATE submissions SET intake_status = 'finalized', finalized_at = now(), collection_code = 'owner', updated_at = now() WHERE id = $1",
    [submission.id],
  );
  return { submissionId: input.submissionId, status: "finalized" };
}

export async function ownerSubmissionStatus(input: { submissionId: string; email: string }) {
  const result = await getPool().query<{
    public_id: string;
    intake_status: string;
    owner_category: string | null;
    created_at: Date;
    video_count: string;
  }>(
    `SELECT s.public_id, s.intake_status, s.owner_category, s.created_at,
            (SELECT COUNT(*)::text FROM videos v WHERE v.submission_id = s.id AND v.deleted_at IS NULL) AS video_count
     FROM submissions s
     JOIN researchers r ON r.id = s.researcher_id
     WHERE s.public_id = $1 AND s.submission_kind = 'owner' AND lower(r.email::text) = $2`,
    [input.submissionId.trim(), input.email.trim().toLowerCase()],
  );
  return result.rows[0] ?? null;
}

function statusOf(value: string) {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return "not_provided";
  if (normalized === "not sure" || normalized === "unknown") return "unknown";
  if (normalized === "not applicable") return "not_applicable";
  return "provided";
}
