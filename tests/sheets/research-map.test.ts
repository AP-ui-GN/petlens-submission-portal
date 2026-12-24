import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { syncInventoryTabs } from "../../src/server/google/sheets-mirror";
import { finalizePortalSubmission } from "../../src/server/services/submissions";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("research sheet mapping", () => {
  it("writes recording, dog, and document fields and upgrades the previous inventory header", async () => {
    await resetDatabase();
    const created = await sampleSubmission("sheet-map");
    const videoKey = crypto.randomUUID();
    const documentKey = crypto.randomUUID();
    const video = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: videoKey,
      name: "clip.mp4",
      relativePath: "clip.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(video.id, 4, "drive-map-video");
    const document = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: documentKey,
      name: "note.pdf",
      relativePath: "note.pdf",
      category: "document",
      size: 4,
      mimeType: "application/pdf",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(document.id, 4, "drive-map-document");
    await getPool().query(
      `UPDATE videos SET recorded_on = '2026-02-03', recorded_on_status = 'provided', gait_type_status = 'unknown', surface_status = 'not_provided'
       WHERE client_file_key = $1`,
      [videoKey],
    );
    await getPool().query("UPDATE documents SET description = 'Clinic note' WHERE client_file_key = $1", [documentKey]);
    const dogRef = crypto.randomUUID();
    await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: {
        fullName: "Ruth Chen",
        email: "r.chen.sheet-map@northbank.edu",
        organizationName: "Northbank",
        fieldOfResearch: "Gait",
        researchDetails: "Side view.",
        notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
      },
      dogs: [{ clientRef: dogRef, label: "Maple", breedReported: "Mix", breedReportedStatus: "provided", ageMonthsStatus: "unknown", weightKgStatus: "not_provided", files: [videoKey] }],
    });
    const puts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) {
        return Response.json({
          sheets: ["SUBMISSIONS", "VIDEO INVENTORY", "DOCUMENT INVENTORY", "DOG ENTRIES"].map((title) => ({ properties: { title } })),
        });
      }
      if (init?.method === "PUT") {
        puts.push(String(init.body));
        return Response.json({});
      }
      if (url.includes("VIDEO INVENTORY")) {
        return Response.json({ values: [["Video ID", "Submission ID", "Original filename", "Review", "Drive file id", "Drive link", "SHA-256"]] });
      }
      if (url.includes(":batchUpdate") || url.includes(":clear") || url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await syncInventoryTabs({ clientId: "c", clientSecret: "s", refreshToken: "r", sheetId: "sheet-map" }, fetchImpl, created.submissionId);
    const bodies = puts.map((body) => JSON.parse(body) as { values: string[][] });
    const videos = bodies.find((body) => body.values[0]?.includes("Recording date status"));
    const documents = bodies.find((body) => body.values[0]?.[0] === "Document ID");
    const dogs = bodies.find((body) => body.values[0]?.includes("Breed status"));
    const videoRow = videos?.values.find((row) => row[1] === created.submissionId);
    assert.equal(videoRow?.[6], "2026-02-03");
    assert.equal(videoRow?.[13], "unknown");
    assert.equal(videoRow?.[2]?.startsWith("DOG-"), true);
    assert.equal(documents?.values.some((row) => row[4] === "Clinic note"), true);
    assert.equal(dogs?.values.some((row) => row[4] === "Mix" && row[7] === "unknown"), true);
  });
});
