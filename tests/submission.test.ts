import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeSelectedFile, formatFileSize } from "../src/lib/files";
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

describe("selected files", () => {
  it("shows the filename and size without marking the file stored", () => {
    const described = describeSelectedFile({ name: "walk-side-a.mp4", size: 1536 });
    assert.equal(described.name, "walk-side-a.mp4");
    assert.equal(described.sizeLabel, "1.5 KB");
    assert.equal(described.stored, false);
    assert.equal(formatFileSize(12), "12 B");
  });
});
