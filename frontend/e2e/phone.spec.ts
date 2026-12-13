import { expect, PHONE_SIM, test, type Page } from "./fixtures";

// The finals demo, end to end: a new customer on the simulated phone (its own container and IP address) scans the
// shop's QR code, gives their name and number, gets the code by SMS, orders, and chooses how to pay once the shop
// accepts. Every step reaches the shop's books, and what the shop records reaches the phone.

const API = "http://localhost:8000";
const NUMBER = "9876543210";

type Customer = { id: number; name: string; phone: string; balance: number };
const kavya = async (page: Page): Promise<Customer | undefined> =>
  ((await (await page.request.get(`${API}/customers`)).json()) as Customer[]).find((c) => c.phone === `91${NUMBER}`);

test("a new customer orders from the phone simulator and pays on account, by UPI and in cash", async ({ page, browser }) => {
  test.setTimeout(180_000);
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
  await fetch(`${PHONE_SIM}/phone/clear`, { method: "POST" });

  // ---- the phone: its own address, the shop's server behind it
  const device = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const phone = await device.newPage();
  await phone.goto(PHONE_SIM);
  await expect(phone.locator("#addr")).toHaveText(/^\d+\.\d+\.\d+\.\d+$/);
  await expect(phone.locator("#shop-name")).not.toHaveText("(shop not reachable)");
  const banner = phone.locator("#banner");

  // ---- scan the QR code, open the shop's page, sign up with name and number
  await phone.getByRole("button", { name: "Scan QR code" }).click();
  await phone.locator("#found-open").click();
  const shop = phone.frameLocator("#shop-frame");
  await shop.getByLabel("Your name").fill("Kavya");
  await shop.getByLabel("Your mobile number").fill(NUMBER);
  await shop.getByRole("button", { name: "Send code" }).click();
  await expect(shop.getByTestId("portal-code-sent")).toBeVisible();
  await expect(banner).toContainText("code"); // the SMS arrives on the phone
  await phone.locator("#banner-fill").click(); // and the phone offers the code, as phones do
  await expect(shop.getByLabel("Code sent to your phone")).toHaveValue(/^\d{6}$/);
  await shop.getByRole("button", { name: "Sign in" }).click();
  await expect(shop.getByText("Hello Kavya!", { exact: false })).toBeVisible();

  // the shop's books have a new customer with the checked number
  const added = await kavya(page);
  expect(added?.name).toBe("Kavya");
  expect(added?.balance).toBe(0);

  // ---- order 1: on my account
  const order = async (words: string) => {
    await shop.getByRole("tab", { name: "Order" }).click();
    await shop.getByLabel("Type what you need…").fill(words);
    await shop.getByRole("button", { name: "Send", exact: true }).click();
    await expect(shop.getByTestId("portal-cart")).not.toContainText("Nothing yet");
    await shop.getByRole("button", { name: "Review and place order" }).click();
    await shop.getByRole("button", { name: /Place order/ }).click();
    await expect(shop.getByRole("status")).toContainText("Order placed");
    await expect(banner).toContainText("we got your order");
  };
  await order("2 maggi");

  // the shop sees where it came from and accepts it
  await page.goto("/");
  await page.locator('button[data-tab="online"]').click();
  const card = page.getByTestId("online-new").getByTestId("online-order");
  await expect(card).toContainText("Kavya");
  await expect(card.getByTestId("online-from")).toContainText(/\d+\.\d+\.\d+\.\d+/); // the phone's address
  await card.getByRole("button", { name: "Accept" }).click();
  await expect(banner).toContainText("accepted");

  // the phone asks how to pay
  await shop.getByRole("tab", { name: "My orders" }).click();
  await shop.getByTestId("pay-credit").click({ timeout: 10_000 });
  await shop.getByTestId("pay-credit-yes").click();
  await expect(shop.getByTestId("portal-paid")).toContainText("Added to your account");
  await expect(banner).toContainText("added to your account");
  const first = (await kavya(page))!.balance;
  expect(first).toBeGreaterThan(0);

  // the shop's card says so and hands it over; no second bill
  const packing = page.getByTestId("online-accepted").getByTestId("online-order");
  await expect(packing.getByTestId("online-pay")).toContainText("Put on their account");
  await packing.getByRole("button", { name: "Hand over" }).click();
  await expect(banner).toContainText("handed over");
  expect((await kavya(page))!.balance).toBe(first);

  // ---- the other way round: the shop records a payment, the phone gets a receipt and the account shows it
  await page.request.post(`${API}/transactions`, { data: { customer_id: added!.id, type: "payment", mode: "cash", amount: 10 } });
  await expect(banner).toContainText("received ₹10");
  await shop.getByRole("tab", { name: "My account" }).click();
  await expect(shop.getByTestId("portal-balance")).toContainText(`₹${first - 10}`);

  // ---- order 2: UPI from the phone
  await order("1 sugar");
  await page.getByTestId("online-new").getByTestId("online-order").getByRole("button", { name: "Accept" }).click();
  await shop.getByRole("tab", { name: "My orders" }).click();
  await shop.getByTestId("pay-upi").click({ timeout: 10_000 });
  await shop.getByLabel("UPI PIN").fill("1234");
  await shop.getByTestId("portal-upi").getByRole("button", { name: /^Pay/ }).click();
  await expect(shop.getByTestId("portal-paid").first()).toContainText("Paid by UPI");
  await expect(banner).toContainText("by UPI");
  expect((await kavya(page))!.balance).toBe(first - 10); // a sale, not credit
  await page.getByTestId("online-accepted").getByTestId("online-order").getByRole("button", { name: "Hand over" }).click();

  // ---- order 3: cash in hand, saved when the shop takes the money
  await order("1 parle-g");
  await page.getByTestId("online-new").getByTestId("online-order").getByRole("button", { name: "Accept" }).click();
  await shop.getByRole("tab", { name: "My orders" }).click();
  await shop.getByTestId("pay-cash").click({ timeout: 10_000 });
  await expect(shop.getByTestId("portal-chose-cash")).toBeVisible();
  await expect(banner).toContainText("in cash");
  const cash = page.getByTestId("online-accepted").getByTestId("online-order");
  await expect(cash.getByTestId("online-pay")).toContainText("Will pay cash");
  await cash.getByRole("button", { name: "Cash received, hand over" }).click();
  await expect(page.getByTestId("online-accepted").getByTestId("online-order")).toHaveCount(0);
  expect((await kavya(page))!.balance).toBe(first - 10);

  // ---- the customer's page in the shop app lists all three online orders
  await page.locator('button[data-tab="udhaar"]').click();
  await page.getByRole("button", { name: /Kavya/ }).first().click();
  const theirs = page.getByTestId("customer-online-orders");
  await expect(theirs.locator("li")).toHaveCount(3);
  await expect(theirs).toContainText("On their account");
  await expect(theirs).toContainText("Paid by UPI");
  await expect(theirs).toContainText("Paid in cash");

  // the gateway log beside the phone has every SMS, sent from the shop's server
  await expect(phone.locator("#log li").first()).toContainText(/from \d+\.\d+\.\d+\.\d+/);
  await device.close();
});
