import { defineConfig } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";

// Runs against an already running, throw-away copy of the app:
//   docker compose -p kp-test up -d --build   (with SEED_DEMO=1 and ALLOW_DEMO_RESET=1)
// The tests reset and change its data. Never point them at a real shop.
const AUTH_FILE = "test-results-auth.json"; // written by e2e/global-setup.ts
const token: string = existsSync(AUTH_FILE) ? JSON.parse(readFileSync(AUTH_FILE, "utf-8")).token : "";

export default defineConfig({
  testDir: "./e2e",
  workers: 1, // all tests share one backend
  timeout: 30_000,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: "http://localhost:5173",
    channel: "chrome", // uses the installed Google Chrome
    viewport: { width: 390, height: 844 },
    screenshot: "only-on-failure",
  },
});
export { token };
