import { defineConfig } from "@playwright/test";

// Runs against an already running app (docker compose up, or both dev servers).
// WARNING: these tests reset the demo database.
export default defineConfig({
  testDir: "./e2e",
  workers: 1, // all tests share one backend
  timeout: 30_000,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5173",
    channel: "chrome", // uses the installed Google Chrome
    viewport: { width: 390, height: 844 },
    screenshot: "only-on-failure",
  },
});
