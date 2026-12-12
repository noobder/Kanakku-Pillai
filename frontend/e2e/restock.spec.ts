import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type WebSocketRoute } from "./fixtures";

// Restock flow: salespeople, rates, approval, confirmation, payment, goods in. And the practice call.

test.use({ permissions: ["microphone"], launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

const API = "http://localhost:8000";

async function open(page: Page, key = false) {
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
  if (key) await page.addInitScript(() => localStorage.setItem("dd-gemini-key", "test-gemini-key-123456"));
  await page.context().route("https://wa.me/**", (r) => r.fulfill({ body: "wa" }));
  page.on("dialog", (d) => void d.accept());
  await page.goto("/");
  await page.locator('button[data-tab="order"]').click();
  await page.getByRole("button", { name: "Check low stock" }).click();
  await expect(page.getByRole("status")).toContainText("3 products added");
}

const card = (page: Page) => page.locator("[data-purchase]", { hasText: "Agarwal Traders" });
const stock = async (page: Page, name: string) =>
  (await (await page.request.get(`${API}/items`)).json()).find((i: { name: string }) => i.name === name).qty;

async function rates(page: Page) {
  await card(page).locator('[data-line="Parle-G"]').getByLabel("Rate (₹)").fill("9");
  await card(page).locator('[data-line="Sugar"]').getByLabel("Rate (₹)").fill("40");
}

test("rates, approve, confirm, pay by UPI, goods received", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Edit product: Agarwal Traders" }).click();
  await page.getByLabel("UPI ID (name@bank)").fill("agarwal@okaxis");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(card(page).getByRole("button", { name: "Approve" })).toBeDisabled();
  await rates(page);
  await card(page).getByRole("button", { name: "Approve" }).click();
  await expect(card(page)).toHaveAttribute("data-status", "approved");
  await card(page).getByRole("button", { name: "Pay by UPI" }).click();
  await expect(card(page).getByRole("button", { name: "Pay by UPI" })).toHaveAttribute("aria-pressed", "true");
  const message = await card(page).getByRole("link", { name: "Send on WhatsApp" }).getAttribute("href");
  expect(decodeURIComponent(message!)).toContain("I confirm this order");

  await card(page).getByRole("button", { name: "Salesperson confirmed" }).click();
  await expect(card(page).getByRole("img", { name: "UPI payment QR code" })).toBeVisible();
  await expect(card(page).getByRole("link", { name: "Open UPI app" })).toHaveAttribute("href", /^upi:\/\/pay\?pa=agarwal%40okaxis&.*am=\d+\.00/);
  const before = await stock(page, "Sugar");
  await card(page).getByRole("button", { name: "Goods received" }).click();
  await expect(card(page)).toHaveAttribute("data-status", "received");
  expect(await stock(page, "Sugar")).toBeGreaterThan(before);
  await card(page).getByRole("button", { name: "I have paid" }).click();
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByText("Finished orders (3)", { exact: false })).toBeVisible(); // 2 paid in the demo shop, and this one
});

test("practice call fills in rates for the owner to check; nothing is saved by the AI", async ({ page }) => {
  let socket: WebSocketRoute | undefined;
  const sent: Record<string, unknown>[] = [];
  await page.routeWebSocket(/\/live$/, (ws) => {
    socket = ws;
    ws.onMessage((data) => {
      if (typeof data !== "string") return;
      sent.push(JSON.parse(data));
      if (sent.at(-1)!.type === "start") ws.send(JSON.stringify({ type: "ready" }));
    });
  });
  await open(page, true);
  await card(page).getByRole("button", { name: "Practice call: ask rates" }).click();
  await expect(page.getByTestId("practice-call")).toContainText("No phone call is made");
  await expect.poll(() => sent[0]?.call).toMatchObject({ purpose: "rates" });

  const order = (await (await page.request.get(`${API}/purchases`)).json()).find((p: { supplier: { name: string } }) => p.supplier.name === "Agarwal Traders");
  const sugar = order.lines.find((l: { name: string }) => l.name === "Sugar");
  socket!.send(JSON.stringify({ type: "rate", item_id: sugar.item_id, rate: 41, note: "Friday" }));
  socket!.send(JSON.stringify({ type: "call_ended", agreed: true, summary: "Rates received." }));
  await expect(card(page).locator('[data-line="Sugar"]').getByLabel("Rate (₹)")).toHaveValue("41");
  await expect(page.getByTestId("practice-call")).toContainText("Rates received.");
  const after = (await (await page.request.get(`${API}/purchases`)).json()).find((p: { id: number }) => p.id === order.id);
  expect(after.status).toBe("draft");
  expect(after.lines.every((l: { rate: number | null }) => l.rate === null)).toBe(true);
});

for (const lang of ["en", "ta"]) {
  test(`${lang}: the orders screen fits a small phone and is accessible`, async ({ page }) => {
    await open(page);
    await page.locator("header select").selectOption(lang);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id} ${v.nodes[0].html}`)).toEqual([]);
  });
}
