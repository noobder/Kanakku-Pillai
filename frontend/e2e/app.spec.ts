import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { STRINGS } from "../src/lib/i18n";

const API = "http://localhost:8000";
const TABS = ["home", "bolo", "udhaar", "stock", "order", "hisaab", "shabd"];

declare global {
  interface Window {
    __heard: string[];
    __spoken: string[];
  }
}

test.beforeEach(async ({ page, context, request }) => {
  expect((await request.post(`${API}/reset`)).ok()).toBeTruthy();
  await context.route("https://wa.me/**", (route) => route.fulfill({ body: "whatsapp stub" }));
  // Fake microphone and speaker: each start() "hears" the next queued phrase.
  await page.addInitScript(() => {
    window.__heard = [];
    if (!localStorage.getItem("kp-lang")) localStorage.setItem("kp-lang", "en");
    window.__spoken = [];
    class FakeRecognition {
      onresult?: (e: unknown) => void;
      onend?: () => void;
      start() {
        const text = window.__heard.shift();
        if (text)
          setTimeout(() => {
            this.onresult?.({ results: [[{ transcript: text }]] });
            this.onend?.();
          }, 100);
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: FakeRecognition, webkitSpeechRecognition: FakeRecognition });
    window.speechSynthesis.speak = (u) => {
      window.__spoken.push(u.text);
      setTimeout(() => u.onend?.(new Event("end") as SpeechSynthesisEvent), 30);
    };
  });
  await page.goto("/");
  await page.locator('button[data-tab="bolo"]').click();
  await expect(page.getByText("Recent entries")).toBeVisible();
});

async function say(page: Page, text: string) {
  await page.getByLabel("Type a command").fill(text);
  await page.getByLabel("Send").click();
}

const lastSpoken = (page: Page) => page.evaluate(() => window.__spoken.at(-1) ?? "");
const openTab = (page: Page, name: string) => page.locator(`button[data-tab="${name.toLowerCase()}"]`).click();

async function balance(page: Page, name: string): Promise<number> {
  const rows: { name: string; balance: number }[] = await (await page.request.get(`${API}/customers`)).json();
  return rows.find((r) => r.name === name)?.balance ?? 0;
}

test("voice udhaar in Devanagari, confirmed by spoken haan", async ({ page }) => {
  await page.evaluate(() => window.__heard.push("रमेश का 520 उधार लिखो", "haan haan"));
  await page.getByLabel("Tap to speak").click();
  await expect(page.getByText(/^Done\./)).toBeVisible();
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
  await page.locator('button[data-tab="bolo"]').click();
  await openTab(page, "Order");
  await expect(page.getByText("Parle-G:")).toBeVisible();
});

test("UPI simulation lowers a balance and announces it", async ({ page }) => {
  const total = async () => (await (await page.request.get(`${API}/summary/today`)).json()).total_outstanding;
  const before = await total();
  await page.getByTestId("upi").click();
  await expect(page.getByRole("status")).toContainText("reduced by");
  expect(await lastSpoken(page)).toMatch(/^Received \d+ rupees on /);
  expect(await total()).toBeLessThan(before);
});

test("summary is spoken and the chart has 7 days", async ({ page }) => {
  await say(page, "aaj kitna kamaya");
  await expect.poll(() => lastSpoken(page)).toContain("Today's total sales");
  await openTab(page, "Hisaab");
  await expect(page.locator(".recharts-bar-rectangle")).toHaveCount(7);
});

test("unknown command offers four examples that run", async ({ page }) => {
  await say(page, "mausam kaisa hai");
  await expect.poll(() => lastSpoken(page)).toBe("I did not understand. Please say it again");
  await page.getByRole("button", { name: "How much does Gupta owe" }).click();
  await expect(page.getByText("Gupta ji owes ₹1,740.")).toBeVisible();
});

test("shop words: add, use, reject command words, delete", async ({ page }) => {
  await openTab(page, "Shabd");
  const word = page.getByLabel("Word", { exact: true });
  const meaning = page.getByLabel("Meaning");
  await word.fill("do");
  await meaning.selectOption({ label: "Gupta ji" });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert")).toContainText("command word");
  await word.fill("Chhotu ke papa");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("Word saved");
  await openTab(page, "Bolo");
  await say(page, "Chhotu ke papa ka hisaab");
  await expect(page.getByText("Gupta ji owes ₹1,740.")).toBeVisible();
  await openTab(page, "Shabd");
  await page.getByLabel("Remove Chhotu ke papa").click();
  await expect(page.getByText("Chhotu ke papa", { exact: false })).toHaveCount(0);
});

test("HTML in a customer name is shown as text, not run", async ({ page }) => {
  let dialogs = 0;
  page.on("dialog", (d) => {
    dialogs++;
    void d.dismiss();
  });
  const name = "<img src=x onerror=alert(1)>";
  await page.request.post(`${API}/transactions`, { data: { customer_name: name, type: "udhaar", amount: 10 } });
  await openTab(page, "Udhaar");
  await expect(page.getByText(name)).toBeVisible();
  expect(await page.locator("main img").count()).toBe(0);
  expect(dialogs).toBe(0);
});

test("clear banner when the backend is unreachable, and recovery", async ({ page, context }) => {
  await context.route(`${API}/**`, (route) => route.abort());
  await page.reload();
  await page.locator('button[data-tab="bolo"]').click();
  await expect(page.getByText("The backend is not running")).toBeVisible();
  await context.unroute(`${API}/**`);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("The backend is not running")).toHaveCount(0);
  await expect(page.getByText("Recent entries")).toBeVisible();
});

for (const lang of ["en", "hi", "ta"]) {
  test(`${lang}: no sideways scrolling or cut-off tab labels on small phones`, async ({ page }) => {
    await page.getByRole("combobox").selectOption(lang);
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
  test(`${lang}: speak a command, confirm by voice, hear the reply`, async ({ page }) => {
    await page.getByRole("combobox").selectOption(lang);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await page.evaluate((words) => window.__heard.push(...words), [v.command, v.yes]);
    await page.getByLabel(v.mic).click();
    await expect(page.getByText(v.done)).toBeVisible();
    expect(await balance(page, "Ramesh Kumar")).toBe(1770);
    await expect.poll(() => lastSpoken(page)).toMatch(lang === "ta" ? /ரூபாய்|roopaay/ : new RegExp(v.spoken));
    // The choice survives a reload.
    await page.reload();
  await page.locator('button[data-tab="bolo"]').click();
    await expect(page.getByLabel(v.mic)).toBeVisible();
  });

  test(`${lang}: every example chip is understood`, async ({ page }) => {
    await page.getByRole("combobox").selectOption(lang);
    const phrases = STRINGS[lang as keyof typeof STRINGS].examples;
    for (const phrase of phrases) {
      const parsed = await (await page.request.post(`${API}/parse`, { data: { text: phrase } })).json();
      expect(parsed.type, phrase).not.toBe("unknown");
    }
  });

  test(`${lang}: order message goes out in that language`, async ({ page }) => {
    await page.getByRole("combobox").selectOption(lang);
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
  await expect(page.getByRole("link", { name: "Send reminder" })).toHaveAttribute("href", /wa\.me\/919888800002/);
  expect(errors).toEqual([]);
});
