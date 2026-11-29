import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const API = "http://localhost:8000";

async function open(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Kanakku Pillai" })).toBeVisible();
}

test("first visit: English home page with the logo and a description", async ({ page }) => {
  await open(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveTitle("Kanakku Pillai");
  await expect(page.getByText("the person who keeps a business's accounts", { exact: false })).toBeVisible();
  await expect(page.getByText("Add your Gemini API key", { exact: false })).toBeVisible();
  expect((await page.request.get("/logo.svg")).headers()["content-type"]).toContain("svg");
  await page.getByRole("button", { name: "Start speaking" }).click();
  await expect(page.getByLabel("Type a command")).toBeVisible();
});

test("download all customers, and one customer, as Excel files", async ({ page }) => {
  await open(page);
  const check = async (click: () => Promise<void>, name: RegExp) => {
    const waiting = page.waitForEvent("download");
    await click();
    const download = await waiting;
    expect(download.suggestedFilename()).toMatch(name);
    const bytes = await readFile(await download.path());
    expect(bytes.subarray(0, 2).toString()).toBe("PK"); // xlsx is a zip
  };
  await check(() => page.getByRole("link", { name: "Download all customers (Excel)" }).click(),
    /^kanakku-pillai-all-customers-\d{4}-\d{2}-\d{2}\.xlsx$/);
  await page.locator('button[data-tab="udhaar"]').click();
  await page.getByRole("button", { name: /Sunita Verma/ }).click();
  await check(() => page.getByRole("link", { name: "Download this customer (Excel)" }).click(),
    /^kanakku-pillai-sunita-verma-.*\.xlsx$/);
});

test("reset button follows the server setting", async ({ page }) => {
  const { reset_allowed } = await (await page.request.get(`${API}/health`)).json();
  await open(page);
  await page.locator('button[data-tab="shabd"]').click();
  await expect(page.getByRole("link", { name: "Download all customers (Excel)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reset demo data" })).toHaveCount(reset_allowed ? 1 : 0);
});

for (const lang of ["en", "hi", "ta"]) {
  test(`${lang}: home page fits phones and laptops and is accessible`, async ({ page }) => {
    await open(page);
    await page.getByRole("combobox").selectOption(lang);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px`).toBeLessThanOrEqual(width);
    }
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.any[0]?.message).join(" | ")}`)).toEqual([]);
  });
}

test("wide screens use a sidebar and the full width on every page", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 700 });
  await open(page);
  for (const lang of ["en", "ta"]) {
    await page.locator("header select").selectOption(lang);
    for (const tab of ["home", "bolo", "udhaar", "stock", "order", "hisaab", "shabd"]) {
      await page.locator(`button[data-tab="${tab}"]`).click();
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
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${lang} ${tab}: ${v.id} ${v.nodes.map((n) => n.any[0]?.message).join(" | ")}`)).toEqual([]);
    }
  }
});

test("add a customer from the Credit page", async ({ page }) => {
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
  await open(page);
  await page.locator('button[data-tab="udhaar"]').click();
  await page.getByRole("button", { name: "Add customer" }).click();
  await page.getByLabel("Customer name").fill("Ramesh Kumar");
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByRole("alert")).toContainText("already exists");
  await page.getByLabel("Customer name").fill("Meena Kumari");
  await page.getByLabel("Phone number (optional)").fill("98765 43210");
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByRole("status")).toContainText("Meena Kumari was added.");
  await page.getByRole("button", { name: /Meena Kumari ₹0/ }).click();
  await expect(page.getByRole("link", { name: "Download this customer (Excel)" })).toBeVisible();
});
