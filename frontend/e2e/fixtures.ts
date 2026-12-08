// `test` signed in as the test master admin, in the page and in page.request.
import { test as base, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { AUTH_FILE } from "./global-setup";

export const masterToken = (): string => JSON.parse(readFileSync(AUTH_FILE, "utf-8")).token;

export const test = base.extend({
  storageState: async ({}, use) => {
    await use({
      cookies: [],
      origins: [{ origin: "http://localhost:5173", localStorage: [{ name: "kp-token", value: masterToken() }] }],
    });
  },
  extraHTTPHeaders: async ({}, use) => use({ Authorization: `Bearer ${masterToken()}` }),
});

export { expect };
export type { Page, WebSocketRoute } from "@playwright/test";
