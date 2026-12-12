import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "./fixtures";

// The wake word, and talking over the AI, with Chrome's microphone playing a recording of a made-up word said
// over and over with pauses (the recording stands in for a person saying "Kanakku").

const RATE = 48_000;
const KANAKKU: [number, number][] = [[140, 700], [150, 1100], [135, 500], [160, 1500], [130, 400]];
const WORD = 0.6;

/** A made-up word: a voice whose pitch and "vowel" glide along a path. */
function voice(path: [number, number][], rate: number, seconds = WORD, loud = 0.15): Float32Array {
  const out = new Float32Array(Math.round(seconds * rate));
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / out.length;
    const step = Math.min(path.length - 2, Math.floor(t * (path.length - 1)));
    const k = t * (path.length - 1) - step;
    const pitch = path[step][0] * (1 - k) + path[step + 1][0] * k;
    const formant = path[step][1] * (1 - k) + path[step + 1][1] * k;
    phase += (2 * Math.PI * pitch) / rate;
    let sample = 0;
    for (let h = 1; h <= 20; h++) sample += Math.sin(h * phase) / (1 + ((h * pitch - formant) / 300) ** 2);
    const fade = Math.min(1, t * 20, (1 - t) * 20);
    out[i] = Math.max(-1, Math.min(1, loud * sample * fade));
  }
  return out;
}

function recording(): string {
  const pause = 1.4;
  const samples = new Int16Array(Math.round((WORD + pause) * RATE));
  voice(KANAKKU, RATE).forEach((value, i) => (samples[i] = value * 0x7fff));
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples.byteLength, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.byteLength, 40);
  const file = join(tmpdir(), "kanakku-wake-word.wav");
  writeFileSync(file, Buffer.concat([header, Buffer.from(samples.buffer)]));
  return file;
}

test.use({
  permissions: ["microphone"],
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${recording()}`],
  },
});

test("a word said on its own is checked by the backend, and Kanakku starts the conversation with what came after it", async ({ page }) => {
  test.setTimeout(60_000);
  const messages: { type: string; text?: string }[] = [];
  await page.routeWebSocket(/\/live$/, (socket) => {
    socket.onMessage((data) => {
      if (typeof data !== "string") return;
      const message = JSON.parse(data);
      messages.push(message);
      if (message.type === "start") socket.send(JSON.stringify({ type: "ready" }));
    });
  });
  // The backend's recogniser is stood in for: the first burst is "Rakesh", the next "Kanakku, show monthly sales".
  const bursts: number[] = [];
  await page.route("**/wake", (route) => {
    bursts.push(route.request().postDataBuffer()!.length);
    const woke = bursts.length > 1;
    void route.fulfill({ json: { woke, heard: woke ? "Kanakku, show monthly sales" : "Rakesh", rest: woke ? "show monthly sales" : "" } });
  });
  await page.addInitScript(() => {
    localStorage.setItem("dd-gemini-key", "test-gemini-key-123456");
    localStorage.setItem("kp-lang", "en");
  });
  await page.goto("/");
  await page.mouse.click(5, 5); // the browser needs one click before it may play the AI's voice
  await expect(page.getByRole("button", { name: /Teach/ })).toHaveCount(0); // nothing to teach
  await expect(page.getByTestId("wake-heard")).toContainText("Rakesh", { timeout: 20_000 });
  await expect.poll(() => messages.some((m) => m.type === "said" && m.text === "show monthly sales"), { timeout: 20_000 }).toBe(true);
  expect(bursts[0]).toBeGreaterThan(16_000 * 2 * 0.5); // about the length of the word, as 16 kHz 16-bit audio
  expect(bursts[0]).toBeLessThan(16_000 * 2 * 1.5);
});

test("talking over the AI stops its voice and the owner is heard", async ({ page }) => {
  test.setTimeout(60_000);
  let server: import("@playwright/test").WebSocketRoute | undefined;
  let frames = 0;
  await page.routeWebSocket(/\/live$/, (socket) => {
    server = socket;
    socket.onMessage((data) => {
      if (typeof data !== "string") return void frames++;
      if (JSON.parse(data).type === "start") socket.send(JSON.stringify({ type: "ready" }));
    });
  });
  await page.addInitScript(() => {
    localStorage.setItem("dd-gemini-key", "test-gemini-key-123456");
    localStorage.setItem("kp-lang", "en");
    localStorage.setItem("kp-hands-free", "off");
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Tap to start talking" }).click();
  await expect(page.getByTestId("mic-state").filter({ hasText: "Listening" })).toBeVisible();

  // Twelve seconds of the AI talking (quiet, so its echo is quiet); the recorded word plays every two seconds.
  server!.send(Buffer.alloc(24_000 * 2 * 12));
  await expect(page.getByText("Kanakku Pillai is speaking")).toBeVisible();
  const before = frames;
  await expect(page.getByTestId("mic-state").filter({ hasText: "Listening" })).toBeVisible({ timeout: 8_000 });
  await expect.poll(() => frames, { timeout: 3_000 }).toBeGreaterThan(before + 3); // what was said is sent
});
