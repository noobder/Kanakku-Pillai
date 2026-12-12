import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Page } from "@playwright/test";
import { masterToken } from "./fixtures";

// A worker's whole day in the browser: ask for an account, wait, sign in, do the counter work, and find every
// owner-only thing refused politely. Then the owner sees what the worker did.

const API = "http://localhost:8000";
const master = () => ({ Authorization: `Bearer ${masterToken()}` });

async function say(page: Page, text: string) {
  await page.getByLabel("Type a command").fill(text);
  await page.getByLabel("Send", { exact: true }).click();
}

test("a worker signs up, is approved, works the counter, is refused owner-only things, and the owner sees it all", async ({ page, request }) => {
  expect((await request.post(`${API}/reset`, { headers: master() })).ok()).toBeTruthy();
  const username = `ravi${Date.now()}`;
  await page.addInitScript(() => {
    if (!localStorage.getItem("kp-lang")) localStorage.setItem("kp-lang", "en");
    window.speechSynthesis.speak = (u) => void setTimeout(() => u.onend?.(new Event("end") as SpeechSynthesisEvent), 10);
  });

  // 1. ask for an account on the worker tab, and wait for the master
  await page.goto("/");
  await page.getByRole("button", { name: "Worker", exact: true }).click();
  await page.getByRole("button", { name: "New worker? Ask for an account" }).click();
  await page.getByLabel("Your name").fill("Ravi");
  await page.getByLabel("Email or username").fill(username);
  await page.getByLabel("Password").fill("secret123");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("status")).toBeVisible();
  await page.getByLabel("Password").fill("secret123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("waiting for the master admin");

  // 2. the master approves Ravi as a worker
  const users: { id: number; username: string }[] = await (await request.get(`${API}/users`, { headers: master() })).json();
  const ravi = users.find((u) => u.username === username)!;
  expect((await request.post(`${API}/users/${ravi.id}/employee`, { headers: master() })).ok()).toBeTruthy();

  // 3. signed in: only the counter's screens
  await page.getByLabel("Password").fill("secret123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Talk with Kanakku Pillai" })).toBeVisible();
  for (const tab of ["dashboard", "board", "order", "hisaab"]) await expect(page.locator(`button[data-tab="${tab}"]`)).toHaveCount(0);
  for (const tab of ["home", "udhaar", "stock", "notes"]) await expect(page.locator(`button[data-tab="${tab}"]`)).toBeVisible();
  await expect(page.getByText("Today's numbers")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "How much Maggi is left" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Today's summary" })).toHaveCount(0); // owner-only, so not suggested
  const token = await page.evaluate(() => localStorage.getItem("kp-token"));
  const asRavi = { Authorization: `Bearer ${token}` };
  const balance = async () => ((await (await request.get(`${API}/customers`, { headers: master() })).json()) as { name: string; balance: number }[]).find((c) => c.name === "Ramesh Kumar")!.balance;
  const before = await balance();

  // 4. counter work: credit, a bill paid in cash, a note for the owner
  await say(page, "Ramesh Kumar ka 100 udhaar likho");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(/^Done\./).first()).toBeVisible();
  expect(await balance()).toBe(before + 100);

  await say(page, "customer wants 2 Maggi");
  await expect(page.getByTestId("bill")).toContainText("Maggi");
  await say(page, "that's all");
  await say(page, "I am paying");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("bill")).toHaveCount(0);

  await say(page, "tell the owner the milk did not come");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("the milk did not come", { exact: false }).first()).toBeVisible();

  // 5. owner-only requests get a polite no, and nothing opens
  for (const text of ["show me the monthly sales", "pin this", "give Ramesh Kumar 50 rupees discount", "what are today's sales", "open the board"]) {
    await say(page, text);
    await expect(page.getByText("Only the owner or an admin can do that.").last()).toBeVisible();
    await expect(page.getByTestId("screen")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Planning board" })).toHaveCount(0);
  }
  expect(await balance()).toBe(before + 100); // no discount slipped through

  // the server says no too, whatever the screens show
  for (const path of ["/views/sales_by_month", "/pins", "/dashboard", "/summary/today", "/activity", "/analysis"]) {
    expect((await request.get(`${API}${path}`, { headers: asRavi })).status(), path).toBe(403);
  }
  expect((await request.post(`${API}/screen`, { headers: asRavi, data: { question: "monthly sales" } })).status()).toBe(403);

  // 6. the worker's screens: products without editing, and accessible
  await page.locator('button[data-tab="stock"]').click();
  await expect(page.getByRole("button", { name: "Add product" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
  await page.locator('button[data-tab="udhaar"]').click();
  await expect(page.getByText("Ramesh Kumar").first()).toBeVisible();
  await page.waitForTimeout(600);
  const serious = (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => v.id)).toEqual([]);

  // 7. the owner sees Ravi's work on the board and in the notes
  const team = await (await request.get(`${API}/views/workers`, { headers: master() })).json();
  const row = team.rows.find((r: { name: string }) => r.name === "Ravi");
  expect(row.entries).toBeGreaterThanOrEqual(2);
  const notes: { text: string }[] = await (await request.get(`${API}/notes`, { headers: master() })).json();
  expect(notes.some((n) => n.text.includes("milk did not come"))).toBe(true);

  // 8. signing out, and being blocked
  await request.post(`${API}/users/${ravi.id}/disable`, { headers: master() });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});
