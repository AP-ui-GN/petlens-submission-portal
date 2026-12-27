import { dataCenterScopeFromCookies } from "@/server/services/data-center-access";
import { listDataCenterFiles } from "@/server/services/data-center";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const scope = await dataCenterScopeFromCookies();
  if (!scope) return new Response("Sign in to export.", { status: 401 });
  const url = new URL(request.url);
  const files = await listDataCenterFiles({
    q: url.searchParams.get("q") ?? undefined,
    collection: url.searchParams.get("collection") ?? undefined,
    kind: url.searchParams.get("kind") ?? undefined,
    cameraAngle: url.searchParams.get("cameraAngle") ?? undefined,
    gait: url.searchParams.get("gait") ?? undefined,
    breed: url.searchParams.get("breed") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    dog: url.searchParams.get("dog") ?? undefined,
    scope,
  });
  const header = ["file_id", "kind", "filename", "submission_id", "organization", "collection", "camera_angle", "gait", "availability"];
  const rows = files.map((file) => [
    String(file.public_id ?? ""),
    String(file.kind ?? ""),
    String(file.original_filename ?? ""),
    String(file.submission_id ?? ""),
    String(file.organization_name ?? ""),
    String(file.collection_code ?? ""),
    String(file.human_camera_angle || file.camera_angle_code || file.ai_camera_angle || ""),
    String(file.human_gait || file.gait_type_code || file.ai_gait || ""),
    String(file.availability ?? ""),
  ]);
  if (url.searchParams.get("format") === "xlsx") {
    return new Response(spreadsheet(header, rows), {
      headers: {
        "content-type": "application/vnd.ms-excel",
        "content-disposition": "attachment; filename=\"petlens-data-center.xls\"",
      },
    });
  }
  const lines = [header.join(",")];
  for (const row of rows) lines.push(row.map(csv).join(","));
  return new Response(lines.join("\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": "attachment; filename=\"petlens-data-center.csv\"",
    },
  });
}

function csv(value: unknown) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

function spreadsheet(header: string[], rows: string[][]) {
  const cell = (value: string) => `<Cell><Data ss:Type="String">${escapeXml(value)}</Data></Cell>`;
  const line = (values: string[]) => `<Row>${values.map(cell).join("")}</Row>`;
  return `<?xml version="1.0"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Worksheet ss:Name="Data Center"><Table>
${line(header)}
${rows.map(line).join("\n")}
</Table></Worksheet></Workbook>`;
}

function escapeXml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
