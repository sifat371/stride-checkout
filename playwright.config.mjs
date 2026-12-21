import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.spec.mjs",
  use: {
    baseURL: "http://127.0.0.1:3917",
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  webServer: {
    command: "node server.mjs",
    env: { PORT: "3917", DB_FILE: ":memory:" },
    url: "http://127.0.0.1:3917",
  },
});
