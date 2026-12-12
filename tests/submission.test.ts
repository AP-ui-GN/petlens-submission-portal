import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeSelectedFile, formatFileSize } from "../src/lib/files";
import { notesSchema } from "../src/lib/notes";
import { researcherSchema } from "../src/lib/researcher";

describe("researcher information", () => {
  it("requires name, email, organization, and field of research", () => {
    const parsed = researcherSchema.safeParse({
      fullName: " ",
      email: "not-an-email",
      organizationName: "",
      fieldOfResearch: "",
      researchDetails: "",
    });
    assert.equal(parsed.success, false);
  });

  it("accepts a personal email and blank research details", () => {
    const parsed = researcherSchema.safeParse({
      fullName: "Ruth Chen",
      email: "ruth@gmail.com",
      organizationName: "Northbank",
      fieldOfResearch: "Canine gait",
      researchDetails: "",
    });
    assert.equal(parsed.success, true);
  });
});

describe("additional notes", () => {
  it("requires the dog's issue, the files, and the videos", () => {
    assert.equal(notesSchema.safeParse(" ").success, false);
    assert.equal(notesSchema.safeParse("").success, false);
  });

  it("accepts a note that describes the issue, the files, and the videos", () => {
    const parsed = notesSchema.safeParse(
      "A 7-year-old Labrador is short-striding on the left forelimb. The protocol describes the walkway and trial order. The videos show the trot from the side.",
    );
    assert.equal(parsed.success, true);
  });
});

describe("selected files", () => {
  it("shows the filename and size without marking the file stored", () => {
    const described = describeSelectedFile({ name: "walk-side-a.mp4", size: 1536 });
    assert.equal(described.name, "walk-side-a.mp4");
    assert.equal(described.sizeLabel, "1.5 KB");
    assert.equal(described.stored, false);
    assert.equal(formatFileSize(12), "12 B");
  });
});
