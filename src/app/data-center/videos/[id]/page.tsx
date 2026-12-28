import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { dataCenterScopeFromCookies } from "@/server/services/data-center-access";
import { unknownText, videoDetail } from "@/server/services/data-center";

export const dynamic = "force-dynamic";

export default async function VideoDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cookieStore = await cookies();
  const scope = await dataCenterScopeFromCookies(cookieStore);
  if (!scope) notFound();
  const adminView = scope.kind === "all";
  const video = await videoDetail(id, scope);
  if (!video) notFound();
  const csrf = cookieStore.get("petlens_csrf")?.value ?? "";
  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <p className="text-sm text-muted"><Link href="/data-center">Data Center</Link> / {String(video.public_id)}</p>
      <h1 className="mt-2 text-3xl font-semibold text-navy">{String(video.original_filename ?? video.public_id)}</h1>
      {video.availability === "available" ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="mt-6 max-h-48 bg-black" alt="" src={`/api/data-center/videos/${encodeURIComponent(id)}/thumbnail`} />
          <video className="mt-6 w-full bg-black" controls src={`/api/data-center/videos/${encodeURIComponent(id)}/media`} />
          <p className="mt-3 text-sm">
            <a className="text-teal underline" href={`/api/data-center/videos/${encodeURIComponent(id)}/media?download=1`}>Download original</a>
          </p>
        </>
      ) : (
        <p className="mt-6 text-sm text-danger">
          {video.availability === "historical"
            ? "This file is a historical reference and is not available in current PetLens storage."
            : "The file is not available."}
        </p>
      )}
      <dl className="mt-6 grid gap-3 text-sm md:grid-cols-2">
        <Item label="Video ID" value={video.public_id} />
        <Item label="Submission ID" value={video.submission_id} />
        <Item label="Duration" value={video.duration_ms == null ? "Not provided" : `${video.duration_ms} ms`} />
        <Item label="Resolution" value={video.width && video.height ? `${video.width}×${video.height}` : "Not provided"} />
        <Item label="Frame rate" value={video.fps_average ?? "Not provided"} />
        <Item label="File size" value={video.size_bytes ?? "Not provided"} />
        <Item label="Breed" value={unknownText(video.breed_reported_status, video.breed_reported) !== "Not provided" ? unknownText(video.breed_reported_status, video.breed_reported) : (video.owner_breed || "Not provided")} />
        <Item label="Dog age" value={unknownText(video.age_months_status, video.age_months) !== "Not provided" ? unknownText(video.age_months_status, video.age_months) : (video.age_text || "Not provided")} />
        <Item label="Dog weight" value={unknownText(video.weight_kg_status, video.weight_kg) !== "Not provided" ? unknownText(video.weight_kg_status, video.weight_kg) : (video.weight_text || "Not provided")} />
        <Item label="Recording surface" value={unknownText(video.surface_status, video.surface_code)} />
        <Item label="Camera angle" value={video.human_camera_angle || unknownText(video.camera_angle_status, video.camera_angle_code)} />
        <Item label="Gait" value={video.human_gait || unknownText(video.gait_type_status, video.gait_type_code)} />
        <Item label="Recording date" value={unknownText(video.recorded_on_status, video.recorded_on)} />
        <Item label="Slow motion" value={unknownText(video.is_slow_motion_status, video.is_slow_motion == null ? null : video.is_slow_motion ? "Yes" : "No")} />
        <Item label="Organization" value={video.organization_name} />
        <Item label="Submission status" value={video.intake_status} />
        <Item label="Review status" value={video.review_status} />
        <Item label="AI camera angle" value={video.ai_camera_angle || "Not analyzed"} />
        <Item label="AI gait" value={video.ai_gait || "Not analyzed"} />
        <Item label="AI confidence" value={video.overall_confidence == null ? "Not analyzed" : `${video.confidence_band} (${video.overall_confidence})`} />
        <Item label="AI visibility" value={video.dog_visibility || "Not analyzed"} />
        <Item label="AI quality" value={video.ai_quality || "Not analyzed"} />
        <Item label="Human classification" value={video.classification_review || "Pending"} />
      </dl>
      {video.reason ? <p className="mt-4 text-sm text-muted">{String(video.reason)}</p> : null}
      {adminView ? (
        <form className="mt-8 space-y-3 border border-line p-4" method="post" action="/api/admin/classifications">
          <h2 className="text-lg font-semibold text-navy">Classification review</h2>
          <p className="text-sm text-muted">Accepting or correcting a classification does not approve the submission.</p>
          <input type="hidden" name="csrf" value={csrf} />
          <input type="hidden" name="videoId" value={String(video.public_id)} />
          <label className="block text-sm">Camera angle
            <select className="mt-1 w-full border border-line px-3 py-2" name="cameraAngle" defaultValue={String(video.ai_camera_angle ?? "unknown")}>
              <option value="front">Front</option>
              <option value="side">Side</option>
              <option value="rear">Rear</option>
              <option value="multiple">Multiple</option>
              <option value="unknown">Unknown</option>
            </select>
          </label>
          <label className="block text-sm">Gait
            <select className="mt-1 w-full border border-line px-3 py-2" name="gait" defaultValue={String(video.ai_gait ?? "unknown")}>
              <option value="walk">Walk</option>
              <option value="trot">Trot</option>
              <option value="run">Run</option>
              <option value="other">Other</option>
              <option value="unknown">Unknown</option>
            </select>
          </label>
          <label className="block text-sm">Notes<textarea className="mt-1 w-full border border-line px-3 py-2" name="notes" rows={3} /></label>
          <div className="flex flex-wrap gap-2">
            <button className="border border-navy bg-navy px-3 py-2 text-sm text-white" name="action" value="accept">Accept classification</button>
            <button className="border border-line px-3 py-2 text-sm" name="action" value="correct">Save correction</button>
            <button className="border border-line px-3 py-2 text-sm" name="action" value="unknown">Mark unknown</button>
            <button className="border border-line px-3 py-2 text-sm" name="action" value="unusable">Flag unusable</button>
          </div>
        </form>
      ) : null}
    </main>
  );
}

function Item({ label, value }: { label: string; value: unknown }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd>{value == null || value === "" ? "Not provided" : String(value)}</dd>
    </div>
  );
}
