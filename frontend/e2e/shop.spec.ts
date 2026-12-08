import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { test as anonymous } from "@playwright/test";
import { expect, test, type Page } from "./fixtures";

// Accounts, products, uploads, stock warnings.

const API = "http://localhost:8000";
const unique = () => Math.random().toString(36).slice(2, 7);

async function open(page: Page, tab = "dashboard") {
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
  await page.addInitScript(() => {
    window.speechSynthesis.speak = (u) => void setTimeout(() => u.onend?.(new Event("end") as SpeechSynthesisEvent), 10);
  });
  await page.goto("/");
  await page.locator(`button[data-tab="${tab}"]`).click();
}

async function say(page: Page, text: string) {
  await page.locator('button[data-tab="home"]').click();
  await page.getByLabel("Type a command").fill(text);
  await page.getByLabel("Send").click();
}

const product = async (page: Page, name: string) =>
  (await (await page.request.get(`${API}/items`)).json()).find((i: { name: string }) => i.name === name);

anonymous("a new person waits until the master approves them", async ({ page, browser }) => {
  const name = `ravi${unique()}`;
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.locator("nav")).toHaveCount(0);
  await page.getByRole("button", { name: "New here? Ask for access" }).click();
  await page.getByLabel("Your name").fill("Ravi");
  await page.getByLabel("Username").fill(name);
  await page.getByLabel("Password (6 or more characters)").fill("ravi123456");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("status")).toContainText("after the master admin approves");

  const signIn = async () => {
    await page.getByLabel("Username").fill(name);
    await page.getByLabel("Password (6 or more characters)").fill("ravi123456");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  };
  await signIn();
  await expect(page.getByRole("alert")).toContainText("waiting for the master admin");

  // the master approves from the dashboard
  const login = await page.request.post(`${API}/auth/login`, { data: { username: "tester", password: "secret123" } });
  const masterPage = await browser.newPage({ viewport: { width: 1366, height: 800 } });
  await masterPage.addInitScript((value) => localStorage.setItem("kp-token", value), (await login.json()).token);
  await masterPage.goto("http://localhost:5173");
  await masterPage.locator('button[data-tab="dashboard"]').click();
  await expect(masterPage.getByText("waiting for your approval", { exact: false })).toBeVisible();
  await masterPage.locator(`[data-user="${name}"]`).getByRole("button", { name: "Approve as admin" }).click();
  await expect(masterPage.locator(`[data-user="${name}"]`)).toContainText("Can sign in");

  await signIn();
  await page.locator('button[data-tab="dashboard"]').click();
  await expect(page.getByRole("heading", { name: "Hello, Ravi" })).toBeVisible();
  await expect(page.getByText("People with access")).toHaveCount(0); // admins do not see these
  await expect(page.getByText("What is happening")).toHaveCount(0);

  await masterPage.locator(`[data-user="${name}"]`).getByRole("button", { name: "Block" }).click();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await masterPage.close();
});

anonymous("first run offers an empty shop or sample data, and is accessible", async ({ page }) => {
  await page.route(`${API}/auth/status`, (r) =>
    r.fulfill({ headers: { "access-control-allow-origin": "http://localhost:5173" }, json: { needs_setup: true, shop_empty: true } }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Set up your shop" })).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Create master admin" })).toBeVisible();
  for (const width of [320, 1366]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
});

test("add, find, edit and remove a product by hand", async ({ page }) => {
  await open(page, "stock");
  await page.getByRole("button", { name: "Add product" }).click();
  await page.getByLabel("Name").fill("Dairy Milk");
  await page.getByLabel("Price (₹)").fill("20");
  await page.getByLabel("Stock", { exact: true }).fill("30");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Product saved.");

  await page.getByLabel("Search products").fill("dairy");
  await page.getByRole("button", { name: "Edit product: Dairy Milk" }).click();
  await page.getByLabel("Price (₹)").fill("25");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await product(page, "Dairy Milk")).price).toBe(25);

  page.on("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Edit product: Dairy Milk" }).click();
  await page.getByRole("button", { name: "Remove" }).click();
  await expect.poll(async () => await product(page, "Dairy Milk")).toBeUndefined();
});

test("upload a product list: template, preview, then save", async ({ page }) => {
  await open(page, "stock");
  await page.getByRole("button", { name: "Upload list" }).click();
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Get the template" }).click();
  const template = await waiting;
  expect((await readFile(await template.path())).subarray(0, 2).toString()).toBe("PK");

  const csv = "Name,Quantity,Unit,Price,Warn below\nJeera,10,packet,40,3\nMaggi,,,16,\nBroken,1,piece,free,\n";
  await page.locator('input[type="file"]').setInputFiles({ name: "shop.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByText("1 new, 1 to update, 1 with problems", { exact: false })).toBeVisible();
  expect(await product(page, "Jeera")).toBeUndefined(); // preview saves nothing
  await page.getByRole("button", { name: "Save 2 products" }).click();
  await expect(page.getByRole("status")).toContainText("1 new and 1 updated");
  expect((await product(page, "Jeera")).qty).toBe(10);
  expect((await product(page, "Maggi")).price).toBe(16);
  expect((await product(page, "Maggi")).qty).toBe(96); // empty cell kept the old stock
});

test("product changes by command are confirmed before saving", async ({ page }) => {
  await open(page);
  await say(page, "set price of Maggi to 15");
  await expect(page.getByText("Change the price of Maggi from ₹14 to ₹15?")).toBeVisible();
  expect((await product(page, "Maggi")).price).toBe(14);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Saved. Maggi", { exact: false })).toBeVisible();
  expect((await product(page, "Maggi")).price).toBe(15);

  await say(page, "add 50 Maggi to stock");
  await expect(page.getByText("The stock will become 146 packet", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect((await product(page, "Maggi")).qty).toBe(96);

  await say(page, "new product Jeera price 40 stock 5");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect.poll(async () => (await product(page, "Jeera"))?.price).toBe(40);
});

test("selling out is announced at once, badged, and can be reordered", async ({ page, context }) => {
  await context.route("https://wa.me/**", (r) => r.fulfill({ body: "wa" }));
  await open(page);
  await expect(page.getByTestId("stock-badge")).toHaveText("3");
  await say(page, "6 kilo cheeni becha");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Sugar is now sold out. Please order it.", { exact: false })).toBeVisible();
  await page.locator('button[data-tab="dashboard"]').click();
  await expect(page.getByText("Sugar is out of stock.")).toBeVisible();
  await expect(page.locator('[data-action="sold_out"]').first()).toContainText("Sugar sold out");

  page.on("dialog", (d) => void d.accept());
  await page.locator('button[data-tab="stock"]').click();
  await expect(page.getByText("Out of stock")).toBeVisible();
  await page.getByRole("button", { name: /mangaiye|Order \d/ }).first().click();
  await expect(page.getByRole("link", { name: /WhatsApp:/ })).toBeVisible();
});

anonymous("an employee signs in, leaves a note by voice command, and cannot remove products", async ({ page, request }) => {
  const name = `emp${Date.now()}`;
  const made = await (await request.post("http://localhost:8000/auth/register", { data: { name: "Kumar", username: name, password: "secret123" } })).json();
  const master = JSON.parse(readFileSync("test-results-auth.json", "utf8")).token;
  await request.post(`http://localhost:8000/users/${made.user.id}/employee`, { headers: { Authorization: `Bearer ${master}` } });
  await page.goto("/");
  await page.getByLabel("Email or username").fill(name);
  await page.getByLabel("Password").fill("secret123");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.locator('button[data-tab="home"]')).toBeVisible();
  await expect(page.locator('button[data-tab="dashboard"]')).toHaveCount(0);
  await expect(page.locator('button[data-tab="order"]')).toHaveCount(0);


  await page.getByLabel("Type a command").fill("tell the owner the milk did not come");
  await page.getByLabel("Send", { exact: true }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await page.locator('button[data-tab="notes"]').click();
  await expect(page.getByText("the milk did not come", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Seen" })).toHaveCount(0);

  await page.locator('button[data-tab="stock"]').click();
  await expect(page.getByRole("button", { name: "Add product" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
});

anonymous("a worker asks for an account on the worker tab and sees no money totals", async ({ page, request }) => {
  const name = `worker${Date.now()}`;
  await page.goto("/");
  await page.getByRole("button", { name: "Worker", exact: true }).click();
  await page.getByRole("button", { name: "New worker? Ask for an account" }).click();
  await page.getByLabel("Your name").fill("Selvi");
  await page.getByLabel("Email or username").fill(name);
  await page.getByLabel("Password").fill("secret123");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("status")).toBeVisible();
  const master = { Authorization: `Bearer ${JSON.parse(readFileSync("test-results-auth.json", "utf8")).token}` };
  const users: { id: number; username: string; role: string }[] = await (await request.get(`${API}/users`, { headers: master })).json();
  const asked = users.find((u) => u.username === name)!;
  expect(asked.role).toBe("employee");
  await request.post(`${API}/users/${asked.id}/employee`, { headers: master });
  await page.getByLabel("Password").fill("secret123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Talk with Kanakku Pillai" })).toBeVisible();
  await expect(page.getByText("Today's numbers")).toHaveCount(0);
  await expect(page.locator('button[data-tab="hisaab"]')).toHaveCount(0);
});
