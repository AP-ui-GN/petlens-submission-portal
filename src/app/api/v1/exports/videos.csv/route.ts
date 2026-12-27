import { requireScope } from "@/server/auth/request";
import { streamVideosCsv } from "@/server/services/exports";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireScope(request, "exports:create");
  if (!auth.principal) return auth.response;
  const datasetUser = auth.principal.role === "dataset_user";
  const includePii = !datasetUser && auth.principal.scopes.includes("pii:read");
  const filter = {
    reviewStatus: datasetUser ? "approved" : undefined,
    datasetOnly: datasetUser,
    accessUserId: datasetUser ? auth.principal.userId : undefined,
  };
  const encoder = new TextEncoder();
  let rowCount = 0;
  const stream = new ReadableStream({
    async start(controller) {
      try {
        rowCount = await streamVideosCsv(filter, includePii, (chunk) => controller.enqueue(encoder.encode(chunk)));
        await getPool().query(
          `INSERT INTO dataset_exports (requested_by, token_id, kind, include_pii, row_count, status, completed_at)
           VALUES ($1, $2, 'csv', $3, $4, 'completed', now())`,
          [auth.principal?.userId, auth.principal?.tokenId, includePii, rowCount],
        );
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=videos.csv" },
  });
}
