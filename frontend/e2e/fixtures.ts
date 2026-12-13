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

/** A customer's number is checked with a one-time code. With no SMS set up (as in tests) the code is shown. */
export async function checkPhone(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "Send code" }).click();
  const shown = await page.getByText(/the code is \d{6}/).textContent();
  await page.getByLabel("Code the customer got (6 digits)").fill(shown!.match(/\d{6}/)![0]);
  await expect(page.getByTestId("phone-checked")).toBeVisible();
}

/** A pass for a number checked with a code, through the API (the demo code is in the reply when no SMS is set up). */
export async function phonePass(request: import("@playwright/test").APIRequestContext, phone: string): Promise<string> {
  const api = "http://localhost:8000";
  const sent = await (await request.post(`${api}/otp/send`, { data: { phone } })).json();
  return (await (await request.post(`${api}/otp/verify`, { data: { phone, code: sent.demo_code } })).json()).token;
}

/** Types a question into the board's ask box: the analyst (or, without Gemini, the ready views) answers it. */
export async function askBoard(page: import("@playwright/test").Page, words: string) {
  await page.getByTestId("ask-analyst").fill(words);
  await page.getByTestId("ask-analyst").press("Enter");
}
export type { Page, WebSocketRoute } from "@playwright/test";
