import { defineConfig } from "@playwright/test";
process.env.TZ = "America/Sao_Paulo";
export default defineConfig({
  testDir: "./tests",
  testMatch: "team-136.spec.ts",
  workers: 1,
  retries: 0,
  outputDir: "../.runtime/batch-136/team-playwright",
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:5196",
    headless: true,
    timezoneId: "America/Sao_Paulo",
    viewport: { width: 1440, height: 1000 },
    launchOptions: {
      executablePath:
        process.env.PLAYWRIGHT_EXECUTABLE_PATH || "/usr/bin/chromium",
    },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node tests/fixtures/team-136-server.mjs",
    url: "http://127.0.0.1:5196/tests/fixtures/team-136.html",
    reuseExistingServer: false,
  },
});
