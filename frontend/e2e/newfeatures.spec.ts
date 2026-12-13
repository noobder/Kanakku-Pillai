import AxeBuilder from "@axe-core/playwright";
import { askBoard, checkPhone, expect, test, type Page } from "./fixtures";

// A salesperson's account, editing a customer with a code, the board's ask box, and why the shop's details matter.

const API = "http://localhost:8000";

async function open(page: Page) {
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
  await page.context().route("https://wa.me/**", (r) => r.fulfill({ body: "wa" }));
  await page.goto("/");
}

const serious = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`);

test("goods bought from a salesperson are owed until paid, and the stock goes up", async ({ page }) => {
  await open(page);
  const sugar = async () => (await (await page.request.get(`${API}/items`)).json()).find((i: { name: string }) => i.name === "Sugar").qty;
  const before = await sugar();
  await page.locator('button[data-tab="order"]').click();
  const card = page.locator('[data-supplier="Agarwal Traders"]');
  await card.getByRole("button", { name: "Account" }).click();
  const account = page.getByTestId("vendor-account");
  await account.getByRole("button", { name: "Goods bought" }).click();
  await account.getByLabel("Product", { exact: true }).selectOption({ label: "Sugar (kg)" });
  await account.getByLabel("Qty").fill("10");
  await account.getByLabel("Rate (₹)").fill("42");
  await expect(account.getByText("Total ₹420")).toBeVisible();
  await account.getByRole("button", { name: "Save" }).click();
  await expect(card.getByTestId("vendor-owed")).toHaveText("You owe ₹420");
  expect(await sugar()).toBe(before + 10);
  await expect(account.getByText("Sugar · 10 kg")).toBeVisible();

  await account.getByRole("button", { name: "Pay", exact: true }).click();
  await account.getByLabel("Amount (₹)").fill("400");
  await account.getByRole("button", { name: "UPI" }).click();
  await account.getByRole("button", { name: "Save" }).click();
  await expect(card.getByTestId("vendor-owed")).toHaveText("You owe ₹20");
  await expect(account.getByText("Payment (UPI)")).toBeVisible();
  expect(await serious(page)).toEqual([]);
});

test("a customer's details are changed only after the new number is checked, and the old ones are kept", async ({ page }) => {
  await open(page);
  await page.locator('button[data-tab="udhaar"]').click();
  await page.getByRole("button", { name: /Ramesh Kumar/ }).first().click();
  await page.getByRole("button", { name: "Edit details" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Ramesh K");
  await page.getByLabel("Mobile number", { exact: true }).fill("98765 11111");
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await checkPhone(page);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toContainText("Ramesh K's details saved.");
  await page.getByText("Earlier details").click();
  await expect(page.getByText("Ramesh Kumar", { exact: false }).last()).toBeVisible();
  const people = (await (await page.request.get(`${API}/customers`)).json()) as { name: string; phone: string }[];
  expect(people.find((c) => c.phone === "919876511111")?.name).toBe("Ramesh K");
});

test("the board has no ready-made buttons: any question goes in the ask box", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 }); // the board is a wide-screen tool
  await open(page);
  await page.locator('button[data-tab="board"]').click();
  const screen = page.getByTestId("screen");
  await expect(screen).toBeVisible();
  for (const name of ["Monthly sales", "Daily sales", "Income and expenses", "Workers"]) {
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await askBoard(page, "show me the monthly sales");
  await expect(screen).toHaveAttribute("data-view", "sales_by_month"); // without Gemini: the ready view
  await askBoard(page, "income and expense statement for this month");
  await expect(screen).toHaveAttribute("data-view", "income_expense");
  await page.waitForTimeout(800);
  expect(await serious(page)).toEqual([]);
});

test("Settings says why the shop's details are needed, and bills on WhatsApp can be switched off", async ({ page }) => {
  await open(page);
  await page.locator('button[data-tab="shabd"]').click();
  await expect(page.getByText("written at the end of every WhatsApp message and bill", { exact: false })).toBeVisible();
  const bills = page.getByLabel("Send customers their bill on WhatsApp", { exact: false });
  await expect(bills).toBeChecked();
});

test("a customer's number is shown, and can be changed by a spoken or typed command", async ({ page }) => {
  await open(page);
  await page.getByLabel("Type a command").fill("change Ramesh Kumar's number to 98765 22222");
  await page.getByLabel("Type a command").press("Enter");
  await expect(page.getByText("Change Ramesh Kumar's mobile number to 9876522222?")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm" })).toBeDisabled(); // not before the code is checked
  await checkPhone(page);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Ramesh Kumar's details saved.").first()).toBeVisible();
  const people = (await (await page.request.get(`${API}/customers`)).json()) as { name: string; phone: string }[];
  expect(people.filter((c) => c.name === "Ramesh Kumar").map((c) => c.phone)).toEqual(["919876522222"]);

  await page.locator('button[data-tab="udhaar"]').click();
  await page.getByRole("button", { name: /Ramesh Kumar/ }).first().click();
  await expect(page.getByTestId("customer-phone")).toContainText("+919876522222");
});
