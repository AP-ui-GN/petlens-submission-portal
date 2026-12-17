import { expect, test } from "@playwright/test";
import { videoBatch } from "./files";

const count = Number(process.env.BROWSER_FILE_COUNT ?? "0");

test("uploads a browser-selected batch through the local portal", async ({ page }) => {
  test.skip(count < 1, "Set BROWSER_FILE_COUNT to run a batch.");
  test.setTimeout(Math.max(600_000, count * 1500));
  const email = `batch-${count}-${Date.now()}@northbank.edu`;
  await page.goto("/");
  await page.locator("#fullName").fill("Ruth Chen");
  await page.locator("#email").fill(email);
  await page.locator("#organizationName").fill("Northbank University");
  await page.locator("#fieldOfResearch").fill("Gait");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#notes").fill("A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.");
  await page.getByRole("checkbox").check();
  const started = Date.now();
  await page.locator("#research-files").setInputFiles(videoBatch(count));
  await expect(page.getByText(String(count), { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Submit Research Data" }).click();
  await expect(page.getByText("Submission ID")).toBeVisible({ timeout: Math.max(120_000, count * 1000) });
  const elapsed = Date.now() - started;
  console.log(`browser batch ${count} files ${elapsed}ms`);
});
