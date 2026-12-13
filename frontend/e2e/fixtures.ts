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

/** The phone simulator (phone/ service): its SMS gateway keeps every SMS the app sends. */
export const PHONE_SIM = "http://localhost:5180";

/** The latest 6-digit code sent by SMS to a number ending in `last4`, read from the simulator's gateway. */
export async function smsCode(last4: string): Promise<string> {
  let code = "";
  await expect.poll(async () => {
    const messages: { to: string; text: string }[] = await (await fetch(`${PHONE_SIM}/phone/inbox`)).json();
    const mine = messages.filter((m) => m.to.endsWith(last4) && /\b\d{6}\b/.test(m.text)).pop();
    code = mine?.text.match(/\b\d{6}\b/)?.[0] ?? "";
    return code;
  }, { timeout: 10_000 }).not.toBe("");
  return code;
}

/** A customer's number is checked with a one-time code: shown on screen in demo mode, otherwise read from the SMS the
 * phone simulator received (as the customer would read it out). */
export async function checkPhone(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "Send code" }).click();
  const note = page.getByText(/the code is \d{6}|Code sent to/);
  const text = (await note.first().textContent()) ?? "";
  const code = text.match(/\d{6}/)?.[0] ?? (await smsCode(text.match(/(\d{4})\b/)![1]));
  await page.getByLabel("Code the customer got (6 digits)").fill(code);
  await expect(page.getByTestId("phone-checked")).toBeVisible();
}

/** A pass for a number checked with a code, through the API (the code comes back in demo mode, or by SMS). */
export async function phonePass(request: import("@playwright/test").APIRequestContext, phone: string): Promise<string> {
  const api = "http://localhost:8000";
  const sent = await (await request.post(`${api}/otp/send`, { data: { phone } })).json();
  const code = sent.demo_code ?? (await smsCode(phone.slice(-4)));
  return (await (await request.post(`${api}/otp/verify`, { data: { phone, code } })).json()).token;
}

/** Types a question into the board's ask box: the analyst (or, without Gemini, the ready views) answers it. */
export async function askBoard(page: import("@playwright/test").Page, words: string) {
  await page.getByTestId("ask-analyst").fill(words);
  await page.getByTestId("ask-analyst").press("Enter");
}
export type { Page, WebSocketRoute } from "@playwright/test";
