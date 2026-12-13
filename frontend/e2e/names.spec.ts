import { expect, test } from "./fixtures";

// Names shown in the chosen language's script, and the assistant's name chosen by the owner.

const API = "http://localhost:8000";

test.use({ viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page, context }) => {
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
  await context.route("https://wa.me/**", (route) => route.fulfill({ body: "whatsapp stub" }));
  await page.addInitScript(() => {
    if (!localStorage.getItem("kp-lang")) localStorage.setItem("kp-lang", "en");
  });
});

test("on a Hindi screen, customers' names are written in Devanagari; the records keep one name", async ({ page }) => {
  // The spellings come from Gemini on a real shop; here the answer is given.
  await page.route(/\/names\?lang=hi/, (route) =>
    route.fulfill({ json: { forms: { "Ramesh Kumar": "रमेश कुमार", "Gupta ji": "गुप्ता जी" }, pending: false } }));
  await page.goto("/");
  await expect(page.getByTestId("stock-glance")).toBeVisible();
  await page.locator('button[data-tab="udhaar"]').click();
  await page.getByRole("banner").getByRole("combobox").selectOption("hi");
  await expect(page.getByText("रमेश कुमार").first()).toBeVisible();
  await expect(page.locator(":text-is('गुप्ता जी'):visible").first()).toBeVisible();
  await page.getByRole("banner").getByRole("combobox").selectOption("en");
  await expect(page.getByText("Ramesh Kumar").first()).toBeVisible();
  const stored: { name: string }[] = await (await page.request.get(`${API}/customers`)).json();
  expect(stored.some((c) => c.name === "Ramesh Kumar")).toBe(true);
});

test("the owner names the assistant; the app uses that name", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Talk with Kanakku Pillai" })).toBeVisible();
  await page.locator('button[data-tab="shabd"]').click();
  await page.waitForLoadState("networkidle"); // the saved details fill the form first
  await page.getByLabel("Assistant's name").fill("Lakshmi");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Shop details saved." })).toBeVisible();
  await page.locator('button[data-tab="home"]').click();
  await expect(page.getByRole("heading", { name: "Talk with Lakshmi" })).toBeVisible();
  await page.getByRole("banner").getByRole("combobox").selectOption("hi");
  await expect(page.getByRole("heading", { name: "Lakshmi से बात करें" })).toBeVisible();
  expect((await (await page.request.get(`${API}/shop`)).json()).bot_name).toBe("Lakshmi");
});
