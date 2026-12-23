import { NextResponse } from "next/server";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export async function GET() {
  const [surfaces, angles, gaits, categories, directions, positions, qualities, lighting] = await Promise.all([
    getPool().query<{ code: string; label: string }>("SELECT code, label FROM surface_types WHERE is_active ORDER BY sort_order, code"),
    getPool().query<{ code: string; label: string }>("SELECT code, label FROM camera_angles WHERE is_active ORDER BY sort_order, code"),
    getPool().query<{ code: string; label: string }>("SELECT code, label FROM gait_types WHERE is_active ORDER BY sort_order, code"),
    getPool().query<{ code: string; label: string }>("SELECT code, label FROM document_categories WHERE is_active ORDER BY sort_order, code"),
    getPool().query<{ code: string; label: string }>("SELECT code, label FROM movement_directions WHERE is_active ORDER BY sort_order, code"),
    getPool().query<{ code: string; label: string }>("SELECT code, label FROM camera_positions WHERE is_active ORDER BY sort_order, code"),
    getPool().query<{ code: string; label: string }>("SELECT code, label FROM video_qualities WHERE is_active ORDER BY sort_order, code"),
    getPool().query<{ code: string; label: string }>("SELECT code, label FROM lighting_conditions WHERE is_active ORDER BY sort_order, code"),
  ]);
  return NextResponse.json({
    surfaces: surfaces.rows,
    cameraAngles: angles.rows,
    gaitTypes: gaits.rows,
    documentCategories: categories.rows,
    movementDirections: directions.rows,
    cameraPositions: positions.rows,
    videoQualities: qualities.rows,
    lightingConditions: lighting.rows,
  });
}
