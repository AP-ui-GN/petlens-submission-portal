import { migrate } from "../../src/server/db/migrate";
import { getPool } from "../../src/server/db/pool";
import { createResearchSubmission } from "../../src/server/services/submissions";

let ready = false;

export async function resetDatabase() {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = "postgres://postgres:postgres@127.0.0.1:5432/petlens_test";
  }
  if (!ready) {
    await migrate();
    ready = true;
  }
  await getPool().query(`
    TRUNCATE TABLE
      access_grants, dataset_exports, api_tokens, review_decisions, admin_sessions, admin_users,
      jobs, storage_daily_usage, sheet_sync_state, video_technical_metadata,
      documents, videos, archives, dog_match_candidates, dog_entries, dogs,
      upload_sessions, storage_objects, storage_containers, consent_records,
      submissions, organizations, researchers, audit_events, id_counters
    RESTART IDENTITY CASCADE
  `);
}

export async function sampleSubmission(suffix = "1") {
  const consent = await getPool().query<{ id: string }>(
    "SELECT id FROM consent_versions WHERE version_label = 'placeholder-not-for-production'",
  );
  return createResearchSubmission({
    fullName: "Ruth Chen",
    email: `r.chen.${suffix}@northbank.edu`,
    organizationName: "Northbank",
    fieldOfResearch: "Gait",
    researchDetails: "Side-view trot trials.",
    notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
    idempotencyKey: crypto.randomUUID(),
    consentVersionId: Number(consent.rows[0]?.id),
  });
}
