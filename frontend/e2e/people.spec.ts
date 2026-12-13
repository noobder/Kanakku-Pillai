import { checkPhone, expect, test, type Page } from "./fixtures";

// New people: a customer or salesperson's name can be corrected on the confirm card, and a salesperson is linked to
// the products they supply, by voice command or by ticking them.

const API = "http://localhost:8000";

test.beforeEach(async ({ page }) => {
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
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

const suppliers = async (page: Page) =>
  (await (await page.request.get(`${API}/suppliers`)).json()) as { name: string; phone: string; items: string[] }[];

test("a new customer's name can be corrected on the confirm card", async ({ page }) => {
  await say(page, "add new customer Meena");
  const name = page.getByLabel("Name (you can correct it)");
  await expect(name).toHaveValue("Meena");
  await name.fill("Meena Kumari");
  await page.getByLabel("Mobile number (needed)").fill("9876512345");
  await checkPhone(page);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Meena Kumari", { exact: false }).first()).toBeVisible();
  const people = (await (await page.request.get(`${API}/customers`)).json()) as { name: string; phone: string }[];
  expect(people.find((c) => c.phone === "919876512345")?.name).toBe("Meena Kumari");
});

test("a salesperson added by command, with the name corrected and their products", async ({ page }) => {
  await say(page, "add salesperson Kumar Agencies, 98765 43210, for Maggi and Sugar");
  await expect(page.getByText("Add salesperson Kumar Agencies for", { exact: false })).toBeVisible();
  await page.getByLabel("Name (you can correct it)").fill("Kumar Traders");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Kumar Traders saved. Supplies:", { exact: false })).toBeVisible();
  const kumar = (await suppliers(page)).find((s) => s.name === "Kumar Traders")!;
  expect(kumar.phone).toBe("919876543210");
  expect(kumar.items.join(",")).toMatch(/Maggi/);
  expect(kumar.items.join(",")).toMatch(/Sugar/);
});

test("a salesperson added by hand, ticking the products they supply", async ({ page }) => {
  await page.locator('button[data-tab="order"]').click();
  await page.getByRole("button", { name: "Add salesperson" }).click();
  await page.getByLabel("Name or agency").fill("Lakshmi Agencies");
  await page.getByLabel("Phone number").fill("9876500000");
  const list = page.getByRole("group", { name: "Products they supply" });
  await list.getByRole("checkbox").first().check();
  const first = (await list.locator("label").first().locator("span").first().textContent())!.trim();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Lakshmi Agencies")).toBeVisible();
  expect((await suppliers(page)).find((s) => s.name === "Lakshmi Agencies")!.items).toContain(first);
});
