import assert from "node:assert/strict";
import { describe, it } from "node:test";
import nextConfig from "../../next.config";
import { clientIp } from "../../src/server/security/client-ip";
import { originAllowed } from "../../src/server/security/origin";
import { csvCell } from "../../src/server/services/exports";
import { parseMetadataCsv } from "../../src/lib/metadata-csv";
import { magicByteProblem } from "../../src/lib/magic";

describe("request security", () => {
  it("requires Origin on state-changing requests and ignores forwarded addresses unless the proxy is trusted", () => {
    const post = new Request("http://localhost/api/submissions", { method: "POST" });
    assert.equal(originAllowed(post), false);
    const same = new Request("http://localhost/api/submissions", { method: "POST", headers: { origin: "http://localhost", host: "localhost" } });
    assert.equal(originAllowed(same), true);
    const foreign = new Request("http://localhost/api/submissions", { method: "POST", headers: { origin: "https://evil.example", host: "localhost" } });
    assert.equal(originAllowed(foreign), false);
    const forged = new Request("http://localhost/api/submissions", {
      method: "POST",
      headers: { origin: "https://evil.example", host: "localhost", "x-forwarded-host": "evil.example" },
    });
    delete process.env.PETLENS_TRUST_PROXY;
    assert.equal(originAllowed(forged), false);
    process.env.PETLENS_TRUST_PROXY = "1";
    assert.equal(originAllowed(forged), true);
    delete process.env.PETLENS_TRUST_PROXY;
    const opaque = new Request("http://localhost/api/admin/session", {
      method: "POST",
      headers: { origin: "null", host: "localhost", "sec-fetch-site": "same-origin" },
    });
    assert.equal(originAllowed(opaque), true);
    const opaqueForeign = new Request("http://localhost/api/admin/session", {
      method: "POST",
      headers: { origin: "null", host: "localhost", "sec-fetch-site": "cross-site" },
    });
    assert.equal(originAllowed(opaqueForeign), false);
    const get = new Request("http://localhost/api/health");
    assert.equal(originAllowed(get), true);
    const forwarded = new Request("http://localhost/api/uploads", { headers: { "x-forwarded-for": "203.0.113.5" } });
    delete process.env.PETLENS_TRUST_PROXY;
    assert.equal(clientIp(forwarded), "direct");
    process.env.PETLENS_TRUST_PROXY = "1";
    assert.equal(clientIp(forwarded), "203.0.113.5");
    delete process.env.PETLENS_TRUST_PROXY;
  });

  it("sends a content security policy and does not advertise the framework", async () => {
    assert.equal(nextConfig.poweredByHeader, false);
    const headers = await nextConfig.headers?.();
    const values = headers?.[0]?.headers ?? [];
    const csp = values.find((header) => header.key === "Content-Security-Policy")?.value ?? "";
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /connect-src 'self' https:\/\/\*\.r2\.cloudflarestorage\.com/);
  });
});

describe("metadata helpers", () => {
  it("guards spreadsheet formulas and reads a metadata csv", () => {
    assert.equal(csvCell("=cmd()"), "'=cmd()");
    assert.equal(magicByteProblem("notes.pdf", Buffer.from("%PDF-1.7")), null);
    assert.match(magicByteProblem("notes.pdf", Buffer.from("not a pdf")) ?? "", /PDF/);
    assert.equal(magicByteProblem("clip.avi", Buffer.from("RIFF....AVI ")), null);
    assert.match(magicByteProblem("clip.avi", Buffer.from("not an avi file")) ?? "", /AVI/);
    const rows = parseMetadataCsv("file,dog,gait_type\nwalk.mp4,Ada,trot\n");
    assert.equal(rows[0]?.fileName, "walk.mp4");
    assert.equal(rows[0]?.gaitType, "trot");
  });
});
