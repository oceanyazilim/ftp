import { defineConfig } from "@playwright/test";
import { randomBytes } from "node:crypto";

/**
 * End-to-end tests against a fresh local stack (PGlite + production Next.js
 * build, jobs inline). Uses the locally installed Chrome (no browser download).
 * Credentials are generated per run and never stored.
 */
const PORT = 3322;
process.env.E2E_ADMIN_EMAIL ??= "e2e-admin@ocean.localhost";
process.env.E2E_ADMIN_PASSWORD ??= `E2e-${randomBytes(9).toString("base64url")}-7x`;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: process.env.E2E_BROWSER_CHANNEL ?? "chrome",
    headless: true,
    viewport: { width: 1600, height: 1000 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: `npx tsx scripts/local-stack.ts --prod --fresh --port ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: {
      OCEAN_LOCAL_DATA: "data/e2e",
      OCEAN_LOCAL_DB_PORT: "55499",
      OCEAN_ADMIN_EMAIL: process.env.E2E_ADMIN_EMAIL!,
      OCEAN_ADMIN_PASSWORD: process.env.E2E_ADMIN_PASSWORD!,
      OCEAN_ORG_NAME: "E2E Label Group",
    },
  },
});
