import AxeBuilder from "@axe-core/playwright";
import { checkPhone, expect, phonePass, test, type Page } from "./fixtures";
import { STRINGS } from "../src/lib/i18n";

const API = "http://localhost:8000";
const TABS = ["home", "dashboard", "bolo", "udhaar", "stock", "order", "hisaab", "shabd"];

test.beforeEach(async ({ page, context, request }) => {
  expect((await request.post(`${API}/reset`)).ok()).toBeTruthy();
  await context.route("https://wa.me/**", (route) => route.fulfill({ body: "whatsapp stub" }));
  await page.addInitScript(() => {
    if (!localStorage.getItem("kp-lang")) localStorage.setItem("kp-lang", "en");
  });
  await page.goto("/");
  await expect(page.getByTestId("stock-glance")).toBeVisible();
});

async function say(page: Page, text: string) {
  await page.getByLabel("Type a command").fill(text);
  await page.getByLabel("Send").click();
}

async function openTab(page: Page, name: string) {
  const tab = name.toLowerCase();
  const button = page.locator(`button[data-tab="${tab === "bolo" ? "home" : tab}"]`);
  await button.click();
}

async function balance(page: Page, name: string): Promise<number> {
  const rows: { name: string; balance: number }[] = await (await page.request.get(`${API}/customers`)).json();
  return rows.find((r) => r.name === name)?.balance ?? 0;
}

test("a Devanagari credit command is saved after confirming", async ({ page }) => {
  await say(page, "रमेश का 520 उधार लिखो");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(/^Done\./).first()).toBeVisible();
  expect(await balance(page, "Ramesh Kumar")).toBe(1770);
});

test("nothing is saved on cancel or negation", async ({ page }) => {
  const before = await balance(page, "Gupta ji");
  await say(page, "Gupta ji ne 500 jama kiye");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Okay, cancelled.")).toBeVisible();
  await say(page, "Gupta ji ka 500 udhaar mat likho");
  await expect(page.getByText("I did not understand. Please say it again")).toBeVisible();
  expect(await balance(page, "Gupta ji")).toBe(before);
});

test("goods on credit lower the stock, and two people with one name are told apart", async ({ page }) => {
  await page.request.post(`${API}/customers`, { data: { name: "Akash", phone: "9876501111", phone_token: await phonePass(page.request, "9876501111") } });
  await page.request.post(`${API}/customers`, { data: { name: "Akash", phone: "9876502222", phone_token: await phonePass(page.request, "9876502222") } });
  await say(page, "Akash ka 50 udhaar likho");
  await page.getByRole("button", { name: /Akash .*2222/ }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("customer-screen")).toContainText("2222");
  await expect(page.getByTestId("customer-screen")).toContainText("₹50");
});

test("a bill is listed, edited, read back, and a spoken yes after the money is taken saves it", async ({ page }) => {
  const stock = async () => (await (await page.request.get(`${API}/items`)).json()).find((i: { name: string }) => i.name === "Maggi").qty;
  await say(page, "customer wants 2 Maggi and 1 kilo sugar");
  await expect(page.getByTestId("bill")).toContainText("Sugar");
  await say(page, "change Maggi to 4");
  await say(page, "remove sugar");
  await expect(page.getByTestId("bill")).not.toContainText("Sugar");
  await say(page, "repeat the list");
  await expect(page.getByText("4 packet Maggi ₹56. Total ₹56.", { exact: false }).first()).toBeVisible();
  await say(page, "that's all");
  await say(page, "I am paying");
  expect(await stock()).toBe(96); // nothing is saved until the owner says the money is in
  await say(page, "yes");
  await expect(page.getByTestId("bill")).toHaveCount(0); // no second tap on Confirm needed
  expect(await stock()).toBe(92);
});

test("a bill goes on a first-time customer's account with their number", async ({ page }) => {
  await say(page, "customer wants 2 Maggi");
  await expect(page.getByTestId("bill")).toBeVisible();
  await say(page, "add it to Selvi account");
  await expect(page.getByRole("button", { name: "Confirm" })).toBeDisabled();
  await page.getByLabel("Mobile number (needed)").fill("9000000088");
  await expect(page.getByRole("button", { name: "Confirm" })).toBeDisabled(); // not until the number is checked
  await checkPhone(page);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("bill")).toHaveCount(0);
  expect(await balance(page, "Selvi")).toBe(28);
});

test("a similar name never touches an existing khata", async ({ page }) => {
  await say(page, "Rakesh ne 200 diye");
  await expect(page.getByText("No account found for Rakesh.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm" })).toHaveCount(0);
});

test("double tapping Confirm saves once", async ({ page }) => {
  await say(page, "Ramesh ka 100 udhaar likho");
  await page.getByRole("button", { name: "Confirm" }).dblclick();
  await expect(page.getByText(/^Done\./)).toBeVisible();
  expect(await balance(page, "Ramesh Kumar")).toBe(1350);
});

test("sale, stock question, impossible unit", async ({ page }) => {
  await say(page, "do Maggi becha");
  await page.getByRole("button", { name: "UPI", exact: true }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("94 packet Maggi left")).toBeVisible();
  await say(page, "Maggi kitna bacha hai");
  await expect(page.getByText("Maggi: 94 packet left.", { exact: false })).toBeVisible();
  await say(page, "2 kilo Maggi becha");
  await expect(page.getByText("Maggi is sold in packet", { exact: false })).toBeVisible();
});

test("order opens WhatsApp for the right distributor and survives reload", async ({ page, context }) => {
  await say(page, "Parle-G ke 2 case aur 10 kilo cheeni order karo");
  const popup = context.waitForEvent("page");
  await page.getByRole("button", { name: "Confirm" }).click();
  const opened = await popup;
  await opened.waitForURL(/wa\.me\/919999900001/);
  expect(decodeURIComponent(opened.url())).toContain("Parle-G: 2 case");
  await opened.close();
  await page.reload();
  await openTab(page, "Order");
  await expect(page.getByText("Parle-G:")).toBeVisible();
});

test("UPI simulation lowers a balance and announces it", async ({ page }) => {
  const total = async () => (await (await page.request.get(`${API}/summary/today`)).json()).total_outstanding;
  const before = await total();
  await openTab(page, "udhaar");
  await page.getByTestId("upi").click();
  await expect(page.getByRole("status")).toContainText("reduced by");
  expect(await total()).toBeLessThan(before);
});

test("the summary is answered and accounts show the chart and run-out forecast", async ({ page }) => {
  await say(page, "aaj kitna kamaya");
  await expect(page.getByText("Today's sales", { exact: false }).first()).toBeVisible();
  await openTab(page, "Hisaab");
  await expect(page.locator(".recharts-bar-rectangle")).toHaveCount(7);
  await expect(page.getByTestId("forecast").getByRole("row")).toHaveCount(16);
});

test("the conversation is kept after leaving the screen", async ({ page }) => {
  await say(page, "Maggi kitna bacha hai");
  await expect(page.getByTestId("product-screen")).toContainText("Maggi");
  await openTab(page, "dashboard");
  await openTab(page, "home");
  await page.getByRole("button", { name: "Transcript" }).click();
  await expect(page.getByRole("log")).toContainText("Maggi kitna bacha hai");
});

test("unknown command offers four examples that run", async ({ page }) => {
  await say(page, "mausam kaisa hai");
  await page.getByRole("button", { name: "How much does Gupta owe" }).click();
  await expect(page.getByText("Gupta ji owes ₹1,740.")).toBeVisible();
});

test("Settings no longer has shop words", async ({ page }) => {
  await openTab(page, "Shabd");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByText("Shop words")).toHaveCount(0);
  await expect(page.getByPlaceholder("Example: Pinku's mummy")).toHaveCount(0);
});

test("HTML in a customer name is shown as text, not run", async ({ page }) => {
  let dialogs = 0;
  page.on("dialog", (d) => {
    dialogs++;
    void d.dismiss();
  });
  const name = "<img src=x onerror=alert(1)>";
  await page.request.post(`${API}/transactions`, { data: { customer_name: name, customer_phone: "9876512345", type: "udhaar", amount: 10, phone_token: await phonePass(page.request, "9876512345") } });
  await openTab(page, "Udhaar");
  await expect(page.getByText(name)).toBeVisible();
  expect(await page.locator("main img").count()).toBe(0);
  expect(dialogs).toBe(0);
});

test("clear banner when the backend is unreachable, and recovery", async ({ page, context }) => {
  await context.route(`${API}/**`, (route) => route.abort());
  await page.reload();
  await expect(page.getByText("The backend is not running")).toBeVisible();
  await context.unroute(`${API}/**`);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("The backend is not running")).toHaveCount(0);
  await openTab(page, "dashboard");
  await expect(page.getByRole("heading", { name: "Hello, Tester" })).toBeVisible();
});

test("the app name is written in the chosen language's script", async ({ page }) => {
  const banner = page.getByRole("banner");
  for (const [lang, name] of [["hi", "कणक्कु पिल्लै"], ["ta", "கணக்குப் பிள்ளை"], ["en", "Kanakku Pillai"]]) {
    await banner.getByRole("combobox").selectOption(lang);
    await expect(banner.getByRole("heading", { name })).toBeVisible();
    await expect(page).toHaveTitle(name);
  }
});

for (const lang of ["en", "hi", "ta"]) {
  test(`${lang}: no sideways scrolling or cut-off tab labels on small phones`, async ({ page }) => {
    await page.getByRole("banner").getByRole("combobox").selectOption(lang);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 640 });
      for (const tab of TABS) {
        await openTab(page, tab);
        await page.waitForTimeout(250);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${tab} ${width}`).toBeLessThanOrEqual(width);
      }
      const clipped = await page
        .locator("nav button")
        .evaluateAll((buttons) => buttons.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent));
      expect(clipped, `${width}px`).toEqual([]);
    }
  });
}

const VOICE = {
  hi: { code: "hi-IN", mic: "बोलने के लिए दबाइए", command: "रमेश का 520 उधार लिखो", yes: "हाँ", done: /^हो गया/, spoken: "रुपये", whatsapp: "नमस्ते" },
  en: { code: "en-IN", mic: "Tap to speak", command: "Add 520 credit to Ramesh", yes: "yes", done: /^Done/, spoken: "rupees", whatsapp: "Hello" },
  ta: { code: "ta-IN", mic: "பேச அழுத்தவும்", command: "ரமேஷ் கணக்கில் 520 கடன் எழுது", yes: "ஆமா", done: /^முடிந்தது/, spoken: "ரூபாய்", whatsapp: "வணக்கம்" },
};

for (const [lang, v] of Object.entries(VOICE)) {
  test(`${lang}: every example chip is understood`, async ({ page }) => {
    await page.getByRole("banner").getByRole("combobox").selectOption(lang);
    const phrases = STRINGS[lang as keyof typeof STRINGS].examples;
    for (const phrase of phrases) {
      const parsed = await (await page.request.post(`${API}/parse`, { data: { text: phrase } })).json();
      expect(parsed.type, phrase).not.toBe("unknown");
    }
  });

  test(`${lang}: order message goes out in that language`, async ({ page }) => {
    await page.getByRole("banner").getByRole("combobox").selectOption(lang);
    await openTab(page, "order");
    const link = page.locator('a[href^="https://wa.me/"]').first();
    await expect.poll(async () => decodeURIComponent((await link.getAttribute("href")) ?? "")).toContain(v.whatsapp);
  });
}

test("accessibility: no serious violations on any tab", async ({ page }) => {
  const problems: string[] = [];
  for (const tab of TABS) {
    await openTab(page, tab);
    await page.waitForTimeout(300);
    const { violations } = await new AxeBuilder({ page }).analyze();
    for (const v of violations) {
      if (v.impact === "serious" || v.impact === "critical") {
        problems.push(`${tab}: ${v.id} - ${v.nodes.map((n) => n.any[0]?.message).join(" | ")}`);
      }
    }
  }
  expect(problems).toEqual([]);
});

test("no console errors while visiting every tab", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  for (const tab of TABS) {
    await openTab(page, tab);
    await page.waitForTimeout(300);
  }
  await openTab(page, "Udhaar");
  await page.getByRole("button", { name: /Sunita Verma/ }).click();
  await expect(page.getByRole("button", { name: "Send reminder" })).toBeVisible(); // board.spec checks the message itself
  expect(errors).toEqual([]);
});
