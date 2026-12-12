import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";

// The planning board, WhatsApp messages to customers, discounts by command, and "show me ..." opening screens.

const API = "http://localhost:8000";
test.use({ viewport: { width: 1440, height: 900 } }); // the board is a wide-screen planning tool; phones reach it from the dashboard

test.beforeEach(async ({ page, context }) => {
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
  await context.route("https://wa.me/**", (route) => route.fulfill({ body: "whatsapp stub" }));
  await context.route(/news\.google\.com/, (route) => route.abort());
  await page.addInitScript(() => {
    if (!localStorage.getItem("kp-lang")) localStorage.setItem("kp-lang", "en");
  });
  await page.goto("/");
  await expect(page.getByText("Recent entries")).toBeVisible();
});

async function say(page: Page, text: string) {
  await page.getByLabel("Type a command").fill(text);
  await page.getByLabel("Send").click();
}

const balance = async (page: Page, name: string) =>
  ((await (await page.request.get(`${API}/customers`)).json()) as { name: string; balance: number }[]).find((c) => c.name === name)!.balance;

test("the board is one screen: quick buttons change it, a worker note sits in the tray, pins can be removed", async ({ page }) => {
  await page.request.post(`${API}/notes`, { data: { text: "Milk man did not come" } });
  await page.locator('button[data-tab="notes"]').click();
  await page.getByRole("button", { name: "Pin to board" }).first().click();
  await page.locator('button[data-tab="board"]').click();
  await expect(page.getByRole("heading", { name: "Planning board" })).toBeVisible();
  const screen = page.getByTestId("screen");
  await expect(screen).toHaveAttribute("data-view", "sales_by_day"); // never empty
  const tray = page.getByRole("list", { name: "Pinned" });
  await expect(tray.locator('[data-pin="note"]')).toContainText("Milk man did not come");

  await page.getByRole("group", { name: "On screen" }).getByRole("button", { name: "Workers" }).click();
  await expect(screen).toHaveAttribute("data-view", "workers");
  await screen.getByRole("button", { name: "Pin to board" }).click();
  const pinned = tray.locator('[data-pin="workers"]');
  await expect(pinned).toBeVisible();

  await page.getByRole("group", { name: "On screen" }).getByRole("button", { name: "Monthly sales" }).click();
  await expect(screen).toHaveAttribute("data-view", "sales_by_month");
  await pinned.getByRole("button").first().click();
  await expect(screen).toHaveAttribute("data-view", "workers");

  await page.waitForTimeout(1000); // the cross-fade and rows finish before colours are checked
  const serious = (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`)).toEqual([]);

  await pinned.getByRole("button", { name: /^Remove/ }).click();
  await expect(tray.locator('[data-pin="workers"]')).toHaveCount(0);
});

test("typed commands: a discount with a message, a reminder, pinning, and showing a screen", async ({ page, context }) => {
  await say(page, "give Ramesh Kumar 250 rupees discount and send him a message");
  await expect(page.getByText("Give Ramesh Kumar a discount of ₹250? Their balance becomes ₹1,000.", { exact: false })).toBeVisible();
  const whatsapp = context.waitForEvent("page");
  await page.getByRole("button", { name: "Confirm" }).click();
  expect((await whatsapp).url()).toContain("wa.me/");
  await expect(page.getByText("Discount saved. Ramesh Kumar now owes ₹1,000.", { exact: false })).toBeVisible();
  expect(await balance(page, "Ramesh Kumar")).toBe(1000);

  await say(page, "pin the slow products");
  await expect(page.getByRole("heading", { name: "Planning board" })).toBeVisible();
  await expect(page.getByTestId("screen")).toHaveAttribute("data-view", "products");
  await expect(page.getByRole("list", { name: "Pinned" }).locator('[data-pin="products"]')).toBeVisible();

  await page.locator('button[data-tab="home"]').click();
  await say(page, "show me the notes");
  await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();
});

test("owner details go into the reminder, which opens in WhatsApp when the Business API is not set up", async ({ page, context }) => {
  await page.locator('button[data-tab="shabd"]').click();
  await expect(page.getByTestId("whatsapp-mode")).toBeVisible(); // loaded, so typing is not overwritten
  await page.getByLabel("Shop name").fill("Lakshmi Stores");
  await page.getByLabel("Owner's name").fill("Akash");
  await page.getByLabel("Owner's mobile", { exact: false }).fill("9876543210");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Shop details saved.")).toBeVisible();
  await expect(page.getByTestId("whatsapp-mode")).toContainText("ready to send");

  await page.locator('button[data-tab="udhaar"]').click();
  await page.getByRole("button", { name: /Ramesh Kumar/ }).click();
  const whatsapp = context.waitForEvent("page");
  await page.getByRole("button", { name: "Send reminder" }).click();
  const url = decodeURIComponent((await whatsapp).url());
  expect(url).toContain("Lakshmi Stores");
  expect(url).toContain("+919876543210");
  await expect(page.getByText("The message to Ramesh Kumar is ready in WhatsApp", { exact: false })).toBeVisible();
});

test("asking to see figures puts them on the board screen, which fits without scrolling, and “pin this” keeps it", async ({ page }) => {
  await say(page, "show me the monthly sales");
  const screen = page.getByTestId("screen");
  await expect(screen).toHaveAttribute("data-view", "sales_by_month");
  await expect(screen.getByRole("heading", { name: "Monthly sales" })).toBeVisible();
  await expect(screen.getByRole("img").first()).toBeVisible();
  await expect(screen.locator("tbody tr")).toHaveCount(12);
  const fits = () => page.evaluate(() => document.scrollingElement!.scrollHeight <= window.innerHeight + 1);
  expect(await fits()).toBe(true);

  await page.locator('button[data-tab="home"]').click();
  await say(page, "show me Ramesh Kumar's account");
  await expect(screen).toHaveAttribute("data-view", "customer");
  await expect(screen.getByRole("heading", { name: "Customer details: Ramesh Kumar" })).toBeVisible();
  await expect(screen.getByText("Balance", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Pin to board" }).click();
  await expect(page.getByRole("list", { name: "Pinned" }).locator('[data-pin="customer"]')).toContainText("Ramesh Kumar");
  await expect(screen.getByRole("button", { name: "Pinned" })).toBeDisabled();

  await page.getByRole("group", { name: "On screen" }).getByRole("button", { name: "Customers and balances" }).click();
  await expect(screen).toHaveAttribute("data-view", "customers");
  expect(await fits()).toBe(true);
  await page.waitForTimeout(1000); // rows finish fading in before colours are checked
  const serious = (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`)).toEqual([]);

  await page.locator('button[data-tab="home"]').click();
  await say(page, "pin this");
  await expect(page.getByText("Pinned. It is in the tray below the screen.")).toBeVisible();
  await page.locator('button[data-tab="board"]').click();
  await expect(page.getByRole("list", { name: "Pinned" }).locator('[data-pin="customers"]')).toBeVisible();
});

test("the income and expense statement of the month goes on the screen", async ({ page }) => {
  await say(page, "display the income and expense statement for this month");
  const screen = page.getByTestId("screen");
  await expect(screen).toHaveAttribute("data-view", "income_expense");
  await expect(screen.getByRole("heading", { name: "Income and expenses" })).toBeVisible();
  for (const label of ["Income", "Expenses", "Profit or loss", "Owed to suppliers"]) await expect(screen.getByText(label, { exact: true }).first()).toBeVisible();
  await expect(screen.getByRole("img").first()).toBeVisible();
  await expect(screen.locator("tbody tr").first()).toBeVisible();
  await page.waitForTimeout(1000);
  const serious = (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`)).toEqual([]);
});
