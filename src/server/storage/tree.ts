import { getPool } from "@/server/db/pool";
import { currentStorage } from "@/server/storage/runtime";

export async function prepareSubmissionTree(submissionId: string) {
  const storage = currentStorage();
  const root = await storage.ensureContainer({ name: `submissions/${submissionId}` });
  const videos = await storage.ensureContainer({ parent: root, name: "Videos" });
  const dataset = await storage.ensureContainer({ parent: root, name: "Archives" });
  const documents = await storage.ensureContainer({ parent: root, name: "Documents" });
  const submission = await getPool().query<{ id: string }>("SELECT id FROM submissions WHERE public_id = $1", [submissionId]);
  const id = submission.rows[0]?.id;
  if (!id) throw new Error("The submission id is missing.");
  const kinds = [
    ["root", root.id, submissionId],
    ["videos", videos.id, `${submissionId}/Videos`],
    ["dataset", dataset.id, `${submissionId}/Archives`],
    ["documents", documents.id, `${submissionId}/Documents`],
  ] as const;
  for (const [kind, providerId, displayPath] of kinds) {
    await getPool().query(
      `INSERT INTO storage_containers (submission_id, kind, provider, provider_container_id, display_path)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (submission_id, kind) DO UPDATE
         SET provider = EXCLUDED.provider, provider_container_id = EXCLUDED.provider_container_id, display_path = EXCLUDED.display_path`,
      [id, kind, storage.name, providerId, displayPath],
    );
  }
  return { rootId: root.id, videosId: videos.id, datasetId: dataset.id, documentsId: documents.id };
}
