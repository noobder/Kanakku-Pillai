import { checkPhone, expect, test, type Page } from "./fixtures";
import AxeBuilder from "@axe-core/playwright";

// The Gemini key box and what the page sends. /gemini/check and /parse are faked: no key, no cost.

const API = "http://localhost:8000";
const HEADERS = { "access-control-allow-origin": "http://localhost:5173" };
const KEY = "test-gemini-key-123456";

const intent = (over: object) => ({
  type: "add_credit", customer: "Ramesh Kumar", item: null, qty: null, unit: null, amount: 200, items: [],
  confidence: 0.9, parser: "llm", llm_error: null, reply: null, customer_id: 1, item_id: null, ...over,
});

async function open(page: Page) {
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
  await page.addInitScript(() => {
    if (!localStorage.getItem("kp-lang")) localStorage.setItem("kp-lang", "en");
    window.speechSynthesis.speak = (u) => void setTimeout(() => u.onend?.(new Event("end") as SpeechSynthesisEvent), 10);
  });
  await page.goto("/");
  await expect(page.getByTestId("stock-glance")).toBeVisible();
}

const go = (page: Page, tab: "home" | "shabd") => page.locator(`button[data-tab="${tab}"]`).click();

async function say(page: Page, text: string) {
  await go(page, "home");
  await page.getByLabel("Type a command").fill(text);
  await page.getByLabel("Send").click();
}

async function saveKey(page: Page, key: string) {
  await go(page, "shabd");
  await page.getByTestId("gemini").getByRole("button").first().click();
  await page.getByLabel("Paste your Gemini API key").fill(key);
  await page.getByRole("button", { name: "Test and save" }).click();
}

test("a working key is saved, sent with commands, and can be removed", async ({ page }) => {
  const sent: (string | undefined)[] = [];
  await page.route(`${API}/gemini/check`, (r) => r.fulfill({ headers: HEADERS, json: { ok: true, error: null } }));
  await page.route(`${API}/parse`, (r) => {
    sent.push(r.request().headers()["x-gemini-key"]);
    return r.fulfill({ headers: HEADERS, json: intent({}) });
  });
  await open(page);
  await saveKey(page, KEY);
  await expect(page.getByText("Gemini understanding is on")).toBeVisible();

  await page.reload();
  await go(page, "shabd");
  await expect(page.getByText("Gemini understanding is on")).toBeVisible();
  await say(page, "Ramesh took some things, put it on his tab, two hundred");
  await expect(page.getByText("Add ₹200 credit to Ramesh Kumar's account?")).toBeVisible();
  await expect(page.getByText("AI (Gemini)")).toBeVisible();
  expect(sent.at(-1)).toBe(KEY);

  await go(page, "shabd");
  await page.getByTestId("gemini").getByRole("button").first().click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await say(page, "x");
  await expect.poll(() => sent.length).toBe(2);
  expect(sent.at(-1)).toBeUndefined();
});

test("a wrong key is not saved and says why (real backend, malformed key)", async ({ page }) => {
  await open(page);
  await saveKey(page, "bad");
  await expect(page.getByRole("alert")).toContainText("did not accept this key");
  expect(await page.evaluate(() => localStorage.getItem("dd-gemini-key"))).toBeNull();
});

test("when Gemini fails the card says the offline rules were used", async ({ page }) => {
  await page.route(`${API}/parse`, (r) => r.fulfill({ headers: HEADERS, json: intent({ parser: "rules", llm_error: "quota" }) }));
  await open(page);
  await say(page, "Ramesh 200 udhaar");
  await expect(page.getByTestId("llm-error")).toContainText("quota");
  await expect(page.getByRole("button", { name: "Confirm" })).toBeVisible();
});

for (const lang of ["en", "hi", "ta"]) {
  test(`${lang}: the open key box fits a small phone and is accessible`, async ({ page }) => {
    await open(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByRole("banner").getByRole("combobox").selectOption(lang);
    await go(page, "shabd");
    await page.getByTestId("gemini").getByRole("button").first().click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    const { violations } = await new AxeBuilder({ page }).include('[data-testid="gemini"]').analyze();
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  });
}

test("an AI answer is shown, and the next words carry the conversation", async ({ page }) => {
  const bodies: { history: { said: string; replied: string }[] }[] = [];
  await page.route(`${API}/parse`, (r) => {
    bodies.push(r.request().postDataJSON());
    const first = bodies.length === 1;
    return r.fulfill({
      headers: HEADERS,
      json: first
        ? intent({ type: "question", customer: null, customer_id: null, amount: null, reply: "Sunita Verma owes the most." })
        : intent({ type: "unknown", customer: null, customer_id: null, amount: null, reply: "How much should I add?" }),
    });
  });
  await open(page);
  await say(page, "who owes the most?");
  await expect(page.getByText("Sunita Verma owes the most.")).toBeVisible();
  await say(page, "add to her account");
  await expect(page.getByText("How much should I add?")).toBeVisible();
  await expect(page.getByText("I did not understand. Please say it again")).toHaveCount(0);
  expect(bodies[0].history).toEqual([]);
  expect(bodies[1].history).toEqual([{ said: "who owes the most?", replied: "Sunita Verma owes the most." }]);
});

test("a spoken new customer is saved only after confirming", async ({ page }) => {
  await page.route(`${API}/parse`, (r) =>
    r.fulfill({ headers: HEADERS, json: intent({ type: "add_customer", customer: "Meena Kumari", customer_id: null, amount: null }) }));
  await open(page);
  const count = async () => (await (await page.request.get(`${API}/customers`)).json()).length;
  await say(page, "add new customer Meena Kumari");
  await expect(page.getByText("Add Meena Kumari as a new customer?", { exact: false })).toBeVisible();
  expect(await count()).toBe(8);
  await expect(page.getByRole("button", { name: "Confirm" })).toBeDisabled();
  await page.getByLabel("Mobile number (needed)").fill("9876543210");
  await checkPhone(page);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Meena Kumari was added.")).toBeVisible();
  expect(await count()).toBe(9);
});
