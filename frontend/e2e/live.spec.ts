import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type WebSocketRoute } from "./fixtures";
import { masterToken } from "./fixtures";

// Speech-to-speech with the /live connection played by the test and Chrome's fake microphone.

test.use({
  permissions: ["microphone"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

const API = "http://localhost:8000";
const KEY = "test-gemini-key-123456";

const intent = {
  type: "add_credit", customer: "Ramesh Kumar", item: null, qty: null, unit: null, amount: 520, items: [],
  confidence: 1, parser: "llm", llm_error: null, reply: null, customer_id: 1, item_id: null,
};

interface Server {
  socket?: WebSocketRoute;
  messages: Record<string, unknown>[];
  audioFrames: number;
}

async function open(page: Page, lang = "en"): Promise<Server> {
  expect((await page.request.post(`${API}/reset`)).ok()).toBeTruthy();
  const server: Server = { messages: [], audioFrames: 0 };
  await page.routeWebSocket(/\/live$/, (socket) => {
    server.socket = socket;
    socket.onMessage((data) => {
      if (typeof data !== "string") return void server.audioFrames++;
      const message = JSON.parse(data);
      server.messages.push(message);
      if (message.type === "start") socket.send(JSON.stringify({ type: "ready" }));
    });
  });
  await page.addInitScript(
    ([key, language]) => {
      localStorage.setItem("dd-gemini-key", key);
      if (!localStorage.getItem("kp-lang")) localStorage.setItem("kp-lang", language);
    },
    [KEY, lang],
  );
  await page.goto("/");
  return server;
}

const send = (server: Server, message: object) => server.socket!.send(JSON.stringify(message));
const results = (server: Server) => server.messages.filter((m) => m.type === "result");
const balance = async (page: Page) =>
  (await (await page.request.get(`${API}/customers`)).json()).find((c: { name: string }) => c.name === "Ramesh Kumar").balance;

async function talk(page: Page, server: Server) {
  await page.getByRole("button", { name: "Tap to start talking" }).click();
  await expect(page.getByTestId("mic-state").filter({ hasText: "Listening" })).toBeVisible();
  return server;
}

test("conversation: audio streams, captions show, a spoken yes saves once", async ({ page }) => {
  const server = await talk(page, await open(page));
  expect(server.messages[0]).toEqual({ type: "start", key: KEY, language: "en-IN", token: masterToken() });
  await expect.poll(() => server.audioFrames).toBeGreaterThan(3);

  send(server, { type: "transcript", who: "you", text: "add 520 to Ramesh" });
  send(server, { type: "proposal", id: "c1", intent });
  await expect(page.getByText("Add ₹520 credit to Ramesh Kumar's account?")).toBeVisible();
  await expect.poll(() => results(server).length).toBe(1);
  expect(results(server)[0]).toMatchObject({ id: "c1", status: "needs_confirmation" });
  expect(await balance(page)).toBe(1250); // proposing saves nothing

  send(server, { type: "transcript", who: "ai", text: "Shall I add it?" });
  await expect(page.getByTestId("ai-caption")).toContainText("Shall I add it?");
  send(server, { type: "confirm", id: "c1", call: "c2" });
  await expect.poll(() => results(server).length).toBe(2);
  expect(results(server)[1]).toMatchObject({ id: "c2", status: "saved" });
  expect(await balance(page)).toBe(1770);
  send(server, { type: "confirm", id: "c1", call: "c3" }); // a repeat must not save twice
  await expect.poll(() => results(server).length).toBe(3);
  expect(results(server)[2]).toMatchObject({ status: "failed" });
  expect(await balance(page)).toBe(1770);

  await page.getByRole("button", { name: "End conversation" }).click();
  await expect(page.getByRole("button", { name: "Tap to start talking" })).toBeVisible();
});

test("asking for a screen opens it and tells Gemini it is open; numbers end up as digits", async ({ page }) => {
  const server = await talk(page, await open(page));
  send(server, { type: "transcript", who: "ai", text: "Sales are thirty five thousand rupees" });
  send(server, { type: "final", who: "ai", text: "Sales are 35,000 rupees" });
  await expect(page.getByTestId("ai-caption")).toContainText("35,000");
  send(server, { type: "turn_complete" });

  send(server, { type: "proposal", id: "p1", intent: { ...intent, type: "open_page", page: "stock", customer: null, customer_id: null, amount: null } });
  await expect.poll(() => results(server).length).toBe(1);
  expect(results(server)[0]).toMatchObject({ id: "p1", status: "answer" });
  expect(String(results(server)[0].message)).toContain("Products screen is open");
  await expect(page.getByRole("heading", { name: /^Products/ })).toBeVisible();

});

test("tapping Confirm during a conversation tells Gemini", async ({ page }) => {
  const server = await talk(page, await open(page));
  send(server, { type: "proposal", id: "c1", intent });
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect.poll(() => server.messages.some((m) => m.type === "decided")).toBe(true);
  expect(await balance(page)).toBe(1770);
});

test("the microphone is not sent while Gemini is speaking", async ({ page }) => {
  const server = await talk(page, await open(page));
  server.socket!.send(Buffer.alloc(24_000 * 2 * 3)); // three seconds of speech
  await expect(page.getByText("Kanakku Pillai is speaking")).toBeVisible();
  await page.waitForTimeout(400);
  const during = server.audioFrames;
  await page.waitForTimeout(1200);
  expect(server.audioFrames - during).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("mic-state").filter({ hasText: "Listening" })).toBeVisible({ timeout: 8000 });
  await expect.poll(() => server.audioFrames).toBeGreaterThan(during + 3);
});

for (const [code, words] of [["bad_key", "did not accept"], ["quota", "are used up"], ["unavailable", "could not be reached"]]) {
  test(`a ${code} failure is shown at the top and typing still works`, async ({ page }) => {
    const server = await talk(page, await open(page));
    send(server, { type: "error", code });
    await expect(page.getByTestId("gemini-status")).toContainText(words);
    await expect(page.getByRole("button", { name: "Tap to start talking" })).toBeEnabled();
    await page.unroute(`${API}/parse`);
    await page.route(`${API}/parse`, (r) =>
      r.fulfill({ headers: { "access-control-allow-origin": "http://localhost:5173" }, json: intent }));
    await page.getByLabel("Type a command").fill("add 520 to Ramesh");
    await page.getByLabel("Send", { exact: true }).click();
    await expect(page.getByRole("button", { name: "Confirm" })).toBeVisible();
  });
}

for (const lang of ["en", "ta"]) {
  test(`${lang}: the live controls fit a small phone and are accessible`, async ({ page }) => {
    await open(page, lang);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  });
}

test("space bar starts the conversation, but not while typing", async ({ page }) => {
  await open(page);
  await expect(page.getByLabel("Type a command")).toBeVisible();
  await page.getByLabel("Type a command").press("Space");
  await expect(page.getByTestId("mic-state")).toHaveText("Tap to start talking");
  await page.getByRole("banner").getByRole("heading").click();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("mic-state")).toContainText("Listening");
});

test("without the backend's listener, hands-free falls back to the browser's speech service", async ({ page }) => {
  await page.route("**/health", (route) => route.fulfill({ json: { ok: true, gemini_server_key: false, reset_allowed: true, wake_word: false } }));
  await page.addInitScript(() => {
    class FakeWake {
      onresult?: (e: unknown) => void;
      start() {
        setTimeout(() => this.onresult?.({ results: [[{ transcript: "hey Kanakku" }]] }), 100);
      }
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: FakeWake, webkitSpeechRecognition: FakeWake });
  });
  await open(page);
  await page.getByRole("switch", { name: "Hands-free" }).check();
  await expect(page.getByTestId("mic-state")).toContainText("Listening");
});
