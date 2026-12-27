import { defineConfig } from "@playwright/test";

const port = 3100;

export default defineConfig({
  testDir: "e2e",
  timeout: 10 * 60 * 1000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  use: { baseURL: `http://127.0.0.1:${port}` },
  webServer: [
    {
      command: "npx tsx src/server/worker.ts",
      port: 3101,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        ...process.env,
        PETLENS_SKIP_DRIVE: "1",
        PETLENS_ENV: "",
        PETLENS_WORKER_HEALTH_PORT: "3101",
        GOOGLE_OAUTH_CLIENT_ID: "",
        GOOGLE_OAUTH_CLIENT_SECRET: "",
        GOOGLE_OAUTH_REFRESH_TOKEN: "",
        GOOGLE_SHEET_ID: "",
        GOOGLE_DATASET_ROOT_FOLDER_ID: "",
        GOOGLE_INCOMING_FOLDER_ID: "",
        GOOGLE_APPROVED_FOLDER_ID: "",
        GOOGLE_REJECTED_FOLDER_ID: "",
        DATABASE_URL: "postgres://petlens_app:petlens_app@127.0.0.1:5432/petlens_test",
        DATABASE_MIGRATE_URL: "postgres://postgres:postgres@127.0.0.1:5432/petlens_test",
      },
    },
    {
      command: `npx next start -p ${port}`,
      url: `http://127.0.0.1:${port}`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        ...process.env,
        PORT: String(port),
        PETLENS_SKIP_DRIVE: "1",
        PETLENS_ENV: "",
        GOOGLE_OAUTH_CLIENT_ID: "",
        GOOGLE_OAUTH_CLIENT_SECRET: "",
        GOOGLE_OAUTH_REFRESH_TOKEN: "",
        GOOGLE_SHEET_ID: "",
        GOOGLE_DATASET_ROOT_FOLDER_ID: "",
        GOOGLE_INCOMING_FOLDER_ID: "",
        GOOGLE_APPROVED_FOLDER_ID: "",
        GOOGLE_REJECTED_FOLDER_ID: "",
        DATABASE_URL: "postgres://petlens_app:petlens_app@127.0.0.1:5432/petlens_test",
        DATABASE_MIGRATE_URL: "postgres://postgres:postgres@127.0.0.1:5432/petlens_test",
      },
    },
  ],
});
