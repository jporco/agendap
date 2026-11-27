import { defineConfig } from "@playwright/test";

// Coordinator starts a Vite server explicitly. No database or server startup here.
export default defineConfig({
  testDir: "./tests",
  testMatch: "photos-web-136.spec.ts",
  workers: 1,
  retries: 0,
  reporter: "list",
  outputDir: "../.runtime/batch-136/photos-web-ui-results",
  use: {
    baseURL: process.env.PHOTOS_WEB_BASE_URL || "http://127.0.0.1:5178",
    headless: true,
    viewport: { width: 1280, height: 900 },
    timezoneId: "America/Sao_Paulo",
    trace: "retain-on-failure",
    launchOptions: { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH },
  },
});
