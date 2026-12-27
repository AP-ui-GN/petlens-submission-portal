import { expect, test } from "@playwright/test";
import { pdfFile, videoBatch, zipFile } from "./files";

test("submits videos, a pdf, and a zip, then keeps the same submission after refresh", async ({ page }) => {
  const email = `browser-${Date.now()}@northbank.edu`;
  await page.goto("/researcher");
  await expect(page.getByRole("heading", { name: "Research Data Submission" })).toBeVisible();
  await page.locator("#fullName").fill("Ruth Chen");
  await page.locator("#email").fill(email);
  await page.locator("#organizationName").fill("Northbank University");
  await page.locator("#fieldOfResearch").fill("Gait");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#notes").fill("A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.");
  await page.getByRole("checkbox").check();
  await page.locator("#research-files").setInputFiles([videoBatch(2)[0], videoBatch(2)[1], pdfFile(), zipFile()]);
  await expect(page.getByText("walk.mp4").first()).toBeVisible();
  await page.getByRole("button", { name: "Submit Research Data" }).click();
  await expect(page.getByText("Submission ID")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText("Videos received").locator("xpath=..").getByText("3", { exact: true })).toBeVisible();
  await expect(page.getByText("has not been reviewed, approved, or added to the research dataset")).toBeVisible();
  await expect(page.getByText("Stored by PetLens")).toBeVisible();
  await expect(page.getByText("Northbank University")).toBeVisible();
  const submissionId = (await page.getByText(/^PL-\d{4}-/).textContent())?.trim() ?? "";
  expect(submissionId.startsWith("PL-")).toBe(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Submission received" })).toBeVisible();
  await expect(page.getByText(submissionId)).toBeVisible();
  await expect(page.getByRole("button", { name: "Start another submission" })).toBeVisible();
});
