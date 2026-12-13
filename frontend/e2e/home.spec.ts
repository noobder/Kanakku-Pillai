import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { checkPhone, expect, test, type Page } from "./fixtures";

const API = "http://localhost:8000";

async function open(page: Page) {
  await page.goto("/");
  await page.locator('button[data-tab="dashboard"]').click();
  await expect(page.getByRole("heading", { name: "Hello, Tester" })).toBeVisible();
}

const serious = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.any[0]?.message).join(" | ")}`);

test("the dashboard shows the day in plain words, with alerts", async ({ page }) => {
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
  await open(page);
  for (const label of ["Sold today", "Money received today", "People owe you", "Products running out", "Needs your attention", "What is happening", "People with access"]) {
    await expect(page.getByText(label).first()).toBeVisible();
  }
  await expect(page.getByText("will finish in about", { exact: false }).first()).toBeVisible();
  await expect(page.getByTestId("stock-badge")).toHaveText("3");
});

test("download all customers, and one customer, as Excel files", async ({ page }) => {
  await open(page);
  const check = async (click: () => Promise<void>, name: RegExp) => {
    const waiting = page.waitForEvent("download");
    await click();
    const download = await waiting;
    expect(download.suggestedFilename()).toMatch(name);
    expect((await readFile(await download.path())).subarray(0, 2).toString()).toBe("PK");
  };
  await check(() => page.getByRole("button", { name: "Download all customers (Excel)" }).click(),
    /^kanakku-pillai-all-customers-\d{4}-\d{2}-\d{2}\.xlsx$/);
  await page.locator('button[data-tab="udhaar"]').click();
  await page.getByRole("button", { name: /Sunita Verma/ }).click();
  await check(() => page.getByRole("button", { name: "Download this customer (Excel)" }).click(),
    /^kanakku-pillai-sunita-verma-.*\.xlsx$/);
});

for (const lang of ["en", "hi", "ta"]) {
  test(`${lang}: dashboard fits phones and laptops and is accessible`, async ({ page }) => {
    await open(page);
    await page.locator("header select").selectOption(lang);
    for (const width of [320, 390, 1366]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px`).toBeLessThanOrEqual(width);
    }
    expect(await serious(page)).toEqual([]);
  });
}

test("wide screens use a sidebar and the full width on every page", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 700 });
  await open(page);
  for (const lang of ["en", "ta"]) {
    await page.locator("header select").selectOption(lang);
    for (const tab of ["home", "dashboard", "udhaar", "stock", "order", "hisaab", "shabd"]) {
      const button = page.locator(`button[data-tab="${tab}"]`);
      if (await button.isVisible()) await button.click();
      await page.waitForTimeout(300);
      const layout = await page.evaluate(() => {
        const nav = document.querySelector("nav")!.getBoundingClientRect();
        const main = document.querySelector("main")!.getBoundingClientRect();
        return { navWidth: nav.width, navHeight: nav.height, main: main.width, overflow: document.documentElement.scrollWidth };
      });
      expect(layout.navHeight, tab).toBe(700);
      expect(layout.navWidth, tab).toBeLessThan(260);
      expect(layout.main, tab).toBeGreaterThan(1050);
      expect(layout.overflow, tab).toBeLessThanOrEqual(1366);
      expect(await serious(page), `${lang} ${tab}`).toEqual([]);
    }
  }
});

test("add a customer from the Credit page", async ({ page }) => {
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
  await open(page);
  await page.locator('button[data-tab="udhaar"]').click();
  await page.getByRole("button", { name: "Add customer" }).click();
  await page.getByLabel("Customer name").fill("Ramesh Kumar");
  await page.getByLabel("Mobile number").fill("9888800002"); // Sunita's number
  await checkPhone(page);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByRole("alert")).toContainText("Sunita Verma");
  await page.getByLabel("Customer name").fill("Meena Kumari");
  await page.getByLabel("Mobile number").fill("98765 43210");
  await expect(page.getByRole("button", { name: "Save customer" })).toBeDisabled();
  await checkPhone(page);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByRole("status")).toContainText("Meena Kumari was added.");
});

test("light and dark modes are kept, and both are readable on every page", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await open(page);
  await page.getByRole("button", { name: "Light mode" }).first().click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  for (const tab of ["home", "dashboard", "udhaar", "stock", "order", "hisaab", "shabd", "notes"]) {
    await page.locator(`button[data-tab="${tab}"]`).click();
    await page.waitForTimeout(600);
    expect(await serious(page), tab).toEqual([]);
  }
});

test("home fits one screen on a laptop, and the bot can be dragged", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 640 });
  await page.goto("/");
  await expect(page.getByLabel("Type a command")).toBeInViewport();
  const tall = () => page.evaluate(() => document.documentElement.scrollHeight);
  expect(await tall()).toBeLessThanOrEqual(640);
  await page.getByLabel("Type a command").fill("customer wants 2 Maggi and 1 kilo sugar");
  await page.getByLabel("Send").click();
  await expect(page.getByTestId("bill")).toBeVisible();
  expect(await tall()).toBeLessThanOrEqual(640);
  const bot = page.getByRole("button", { name: "Tap to start talking" });
  const before = (await bot.boundingBox())!;
  await page.mouse.move(before.x + 40, before.y + 40);
  await page.mouse.down();
  await page.mouse.move(600, 300, { steps: 5 });
  await page.mouse.up();
  const after = (await bot.boundingBox())!;
  expect(Math.abs(after.x - before.x)).toBeGreaterThan(200);
  await page.reload();
  expect(Math.abs((await bot.boundingBox())!.x - after.x)).toBeLessThan(5);
});

test("the side menu folds to icons, and the assistant never sits on it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/");
  const menu = page.locator("nav.menu");
  const bot = page.getByRole("button", { name: "Tap to start talking" });
  const clear = async () => (await bot.boundingBox())!.x > (await menu.boundingBox())!.width;
  expect(await clear()).toBe(true);

  // Even dragged hard to the left, it stops at the menu's edge.
  const from = (await bot.boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + 40);
  await page.mouse.down();
  await page.mouse.move(5, 300, { steps: 6 });
  await page.mouse.up();
  expect(await clear()).toBe(true);

  await page.getByRole("button", { name: "Fold the menu" }).click();
  await expect.poll(async () => (await menu.boundingBox())!.width).toBeLessThan(100);
  await expect(page.locator('button[data-tab="dashboard"]')).toHaveAccessibleName("Dashboard");
  await page.reload();
  await expect.poll(async () => (await menu.boundingBox())!.width).toBeLessThan(100);
  await page.getByRole("button", { name: "Open the menu" }).click();
  await expect.poll(async () => (await menu.boundingBox())!.width).toBeGreaterThan(200);
  expect(await clear()).toBe(true);
});

test("Home lists every product with its price and stock, sold-out and low ones first", async ({ page }) => {
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
  await page.goto("/");
  const glance = page.getByTestId("stock-glance");
  await expect(glance).toBeVisible();
  await expect(glance.getByText("running low", { exact: false })).toBeVisible();
  const first = glance.getByRole("listitem").first();
  await expect(first.locator("span")).toHaveClass(/red|amber/); // the most urgent product is on top
  await expect(glance.getByText("Maggi")).toBeVisible();
  await expect(glance.getByText("/ packet", { exact: false }).first()).toBeVisible();
  await glance.getByLabel("Find a product").fill("magg");
  await expect(glance.getByRole("listitem")).toHaveCount(1);
  await page.getByRole("tab", { name: "Today's numbers" }).click();
  await expect(page.getByText("Recent entries")).toBeVisible();
  expect(await serious(page)).toEqual([]);
});
