import AxeBuilder from "@axe-core/playwright";
import { expect, PHONE_SIM, smsCode, test, type Page } from "./fixtures";
import { test as plain } from "@playwright/test";

// A customer scans the shop's QR code, signs in with a code, orders by typing to the assistant and tapping +,
// and follows the order while the shop accepts, packs and hands it over on the Online orders page.

const API = "http://localhost:8000";

const serious = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.any[0]?.message).join(" | ")}`);

test("a customer orders from the QR page and the shop moves the order to handed over", async ({ page, browser, request }) => {
  expect((await request.post(`${API}/reset`)).ok()).toBeTruthy();

  // the customer's phone: no shop sign-in at all
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const customer = await phone.newPage();
  await customer.addInitScript(() => {
    window.speechSynthesis.speak = () => undefined;
  });
  await customer.goto("/order");
  await customer.getByLabel("Your name").fill("Meena");
  await customer.getByLabel("Your mobile number").fill("9876501234");
  await customer.getByRole("button", { name: "Send code" }).click();
  await expect(customer.getByTestId("portal-code-sent")).toContainText("by SMS"); // to the phone simulator, not on screen
  await customer.getByLabel("Code sent to your phone").fill(await smsCode("1234"));
  await customer.getByRole("button", { name: "Sign in" }).click();
  await expect(customer.getByText("Hello Meena!", { exact: false })).toBeVisible();
  expect(await serious(customer)).toEqual([]);

  // typed to the assistant, then one more by tapping +
  await customer.getByLabel("Type what you need…").fill("2 maggi");
  await customer.getByRole("button", { name: "Send", exact: true }).click();
  await expect(customer.getByTestId("portal-cart")).toContainText("Maggi");
  await customer.getByRole("button", { name: "Add Parle-G" }).click();
  await expect(customer.getByTestId("portal-cart")).toContainText("Parle-G");
  await customer.getByRole("button", { name: "Review and place order" }).click();
  await customer.getByRole("button", { name: /Place order/ }).click();
  await expect(customer.getByRole("status")).toContainText("Order placed");
  await expect(customer.getByTestId("portal-order")).toContainText("Sent to the shop");

  // the shop sees it with a badge, and moves it along
  await page.goto("/");
  await expect(page.getByTestId("online-badge")).toHaveText("1", { timeout: 20_000 });
  await page.locator('button[data-tab="online"]').click();
  await expect(page.getByTestId("online-qr")).toBeVisible();
  const card = page.getByTestId("online-new").getByTestId("online-order");
  await expect(card).toContainText("Meena");
  await card.getByRole("button", { name: "Accept" }).click();
  const packing = page.getByTestId("online-accepted").getByTestId("online-order");
  await packing.getByRole("button", { name: "Packed, ready" }).click();
  const ready = page.getByTestId("online-ready").getByTestId("online-order");
  await ready.getByRole("button", { name: "UPI" }).click();
  await expect(page.getByTestId("online-ready").getByTestId("online-order")).toHaveCount(0);
  expect(await serious(page)).toEqual([]);

  // the customer's tracker follows
  await customer.reload();
  await customer.getByRole("tab", { name: "My orders" }).click();
  await expect(customer.getByTestId("portal-order")).toContainText("Paid by UPI");
  await phone.close();
});

test("the owner sees payment reminders on the Credit page and they go out by SMS", async ({ page, request }) => {
  await fetch(`${PHONE_SIM}/phone/clear`, { method: "POST" });
  expect((await request.post(`${API}/reset`)).ok()).toBeTruthy();
  await page.goto("/");
  await page.locator('button[data-tab="udhaar"]').click();
  const panel = page.getByTestId("reminders");
  await expect(panel).toContainText("Payment reminders");
  await expect(panel).toContainText(/customers? needs? a reminder/);
  await panel.getByRole("button", { name: "Save limits" }).click();
  await expect(page.getByTestId("reminder-limits")).toBeVisible();
  await panel.getByTestId("send-reminders").click();
  await expect(panel).toContainText(/\d+ sent by SMS/);
  const log: { text: string }[] = await (await fetch(`${PHONE_SIM}/phone/inbox`)).json();
  expect(log.length).toBeGreaterThan(0); // each reminder reached the simulator's SMS gateway
  // sent once: nobody is due again inside the gap
  await expect(panel).toContainText("Nobody needs a reminder right now.");
});

plain("the ordering page refuses a wrong code", async ({ page }) => {
  await page.goto("/order");
  await page.getByLabel("Your name").fill("Test");
  await page.getByLabel("Your mobile number").fill("9876509999");
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("Code sent to your phone").fill("000000");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
});
