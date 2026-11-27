import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  workers: 1,
  retries: 0,
  reporter: "list",
  outputDir: "../.runtime/playwright",
  use: {
    baseURL: "http://127.0.0.1:8020",
    headless: true,
    timezoneId: "America/Sao_Paulo",
    viewport: { width: 1440, height: 1000 },
    launchOptions: { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH },
    trace: "retain-on-failure",
  },
});
