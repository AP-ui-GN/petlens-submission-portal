import { expect, test } from "@playwright/test";
import { hashPassword } from "../src/server/auth/password";
import { totpAt } from "../src/server/auth/totp";
import { getMigratePool, getPool } from "../src/server/db/pool";

const email = "petlens.app@gmail.com";
const temporaryPassword = "temporary owner password";
const nextPassword = "permanent owner password";

test("requires platform-owner password change and authenticator enrollment", async ({ page }) => {
  if (!process.env.DATABASE_URL?.includes("petlens_test")) {
    throw new Error("The administrator MFA browser test must use petlens_test.");
  }
  const migrate = getMigratePool();
  await migrate.query("DELETE FROM admin_mfa_recovery_codes");
  await migrate.query("DELETE FROM admin_mfa_challenges");
  await migrate.query("DELETE FROM admin_sessions");
  await migrate.query("DELETE FROM admin_users WHERE email = $1", [email]);
  await getPool().query(
    `INSERT INTO admin_users (email, display_name, role, status, password_hash, must_change_password, totp_enabled)
     VALUES ($1, 'PetLens platform owner', 'owner', 'active', $2, true, false)`,
    [email, await hashPassword(temporaryPassword)],
  );

  await page.goto("/admin");
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(temporaryPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Change administrator password" })).toBeVisible();
  await page.goto("/admin/storage");
  await expect(page.getByText("Administrator sign-in is required.")).toBeVisible();

  await page.goto("/admin/password");
  await page.locator('input[name="currentPassword"]').fill(temporaryPassword);
  await page.locator('input[name="newPassword"]').fill(nextPassword);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByRole("heading", { name: "Enroll an authenticator" })).toBeVisible();
  await expect(page.locator("svg")).toBeVisible();
  const secret = (await page.getByText(/Setup key:/).textContent())?.replace("Setup key:", "").trim() ?? "";
  expect(secret.length).toBeGreaterThan(10);
  await page.locator('input[name="code"]').fill(totpAt(secret));
  await page.getByRole("button", { name: "Confirm enrollment" }).click();
  await expect(page.getByRole("heading", { name: "Save these recovery codes" })).toBeVisible();
  await page.getByRole("link", { name: "Continue to administration" }).click();
  await expect(page.getByRole("heading", { name: "Submissions" })).toBeVisible();
  await page.goto("/admin/storage");
  await expect(page.getByRole("heading", { name: /Storage/i })).toBeVisible();
});
