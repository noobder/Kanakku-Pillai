// Draws docs/architecture.png and docs/workflow.png.
//   cd frontend && node ../docs/diagrams.mjs      (uses the installed Google Chrome)
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(join(process.cwd(), "package.json"));
const { chromium } = require("@playwright/test");
const here = dirname(fileURLToPath(import.meta.url));

const C = { ink: "#0f172a", muted: "#475569", line: "#cbd5e1", teal: "#0f766e", soft: "#e6f5f3", amber: "#b45309",
  amberSoft: "#fef3c7", violet: "#6d28d9", violetSoft: "#f5f3ff", green: "#15803d", greenSoft: "#f0fdf4", red: "#b91c1c" };

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const text = (x, y, s, size = 17, color = C.ink, weight = 400, anchor = "start") =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}" text-anchor="${anchor}">${esc(s)}</text>`;
const rect = (x, y, w, h, fill = "#fff", stroke = C.line, r = 14, extra = "") =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="1.5" ${extra}/>`;
const box = (x, y, w, h, title, lines, accent = C.teal, fill = "#fff") =>
  rect(x, y, w, h, fill) + `<rect x="${x}" y="${y + 12}" width="5" height="${h - 24}" rx="2.5" fill="${accent}"/>` +
  text(x + 20, y + 30, title, 18, C.ink, 700) + lines.map((l, i) => text(x + 20, y + 54 + i * 21, l, 15, C.muted)).join("");
const group = (x, y, w, h, title, color, fill) =>
  rect(x, y, w, h, fill, color, 20, 'stroke-dasharray="none"') + text(x + 22, y + 34, title, 19, color, 800);
const arrow = (points, color = C.muted, both = false, dashed = false) =>
  `<path d="M${points.map((p) => p.join(" ")).join(" L")}" fill="none" stroke="${color}" stroke-width="2.5"
    marker-end="url(#end-${color.slice(1)})" ${both ? `marker-start="url(#start-${color.slice(1)})"` : ""} ${dashed ? 'stroke-dasharray="7 6"' : ""}/>`;
const tag = (x, y, s, color = C.muted) => {
  const w = s.length * 7.4 + 16;
  return rect(x - w / 2, y - 15, w, 22, "#fff", color, 11) + text(x, y + 1, s, 13, color, 700, "middle");
};
const markers = [C.ink, C.muted, C.teal, C.violet, C.amber, C.green].map((c) => {
  const id = c.slice(1);
  return `<marker id="end-${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="${c}"/></marker>
    <marker id="start-${id}" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M10 0L0 5L10 10z" fill="${c}"/></marker>`;
}).join("");

const svg = (w, h, title, subtitle, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Segoe UI, Arial, sans-serif">
  <defs>${markers}</defs><rect width="${w}" height="${h}" fill="#f8fafc"/>
  ${text(40, 52, title, 32, C.ink, 800)}${text(40, 80, subtitle, 17, C.muted)}${body}</svg>`;

// ------------------------------------------------------------------ architecture
const architecture = svg(1600, 900, "Kanakku Pillai: system architecture",
  "AI listens and suggests. The app checks, the owner confirms, and only the REST API writes to an append-only ledger.",
  [
    group(40, 110, 410, 640, "Browser (React + TypeScript)", C.teal, C.soft),
    box(62, 165, 366, 112, "Voice and text input", ["Talk with Gemini: 16 kHz audio stream", "Simple mic: Web Speech API", "Typed commands"]),
    box(62, 297, 366, 112, "Confirm card", ["Shows exactly what will be saved", "Confirm / Cancel, or a spoken yes / no", "English · Hindi · Tamil"], C.green),
    box(62, 429, 366, 112, "Screens", ["Home, Speak, Credit, Stock, Orders,", "Accounts, Settings", "Excel downloads, WhatsApp links"]),
    box(62, 561, 366, 90, "Audio out", ["Gemini's voice (24 kHz), or browser voice"]),
    box(62, 671, 366, 62, "Gemini key", ["Kept in this browser only"], C.violet),

    group(570, 110, 520, 640, "Backend (FastAPI, Docker)", C.ink, "#ffffff"),
    box(592, 165, 476, 134, "/live  speech-to-speech relay", ["Gemini may only: propose, confirm, cancel, read", "A save needs a yes heard in the owner's own words", "One yes saves once · origin checked"], C.violet, C.violetSoft),
    box(592, 319, 230, 134, "/parse", ["Typed / simple mic", "Gemini text, else", "offline rule parser"], C.violet),
    box(838, 319, 230, 134, "Safety rules", ["Strict name matching", "Unit and stock checks", "Amount limits"], C.amber, C.amberSoft),
    box(592, 473, 476, 112, "REST API: the only way to write", ["customers · transactions · sales · orders · shop words", "summaries · UPI payment (simulated) · Excel export"]),
    box(592, 605, 476, 128, "SQLite ledger (Docker volume)", ["Triggers refuse edit and delete of saved records", "Stock counts and order status can change", "Demo reset is off unless switched on"], C.green, C.greenSoft),

    group(1220, 110, 340, 400, "Google (internet)", C.violet, C.violetSoft),
    box(1240, 165, 300, 134, "Gemini Live", ["gemini-3.8-live", "Hears speech, speaks back,", "calls the app's functions"], C.violet),
    box(1240, 319, 300, 112, "Gemini text", ["gemini-3.5-flash-lite", "Intent and answers for text"], C.violet),
    box(1220, 540, 340, 112, "Browser speech service", ["Used by the simple mic only", "(Chrome / Edge)"]),
    box(1220, 672, 340, 78, "WhatsApp", ["Reminders and orders open as links"], C.green),

    arrow([[450, 220], [592, 220]], C.violet, true), tag(521, 205, "audio  ⇄", C.violet),
    arrow([[450, 362], [592, 362]], C.teal), tag(521, 347, "text", C.teal),
    arrow([[592, 285], [545, 285], [545, 320], [428, 320]], C.amber), tag(522, 303, "proposal", C.amber),
    arrow([[428, 380], [480, 380], [480, 520], [592, 520]], C.green), tag(480, 470, "confirmed save", C.green),
    arrow([[1068, 220], [1240, 220]], C.violet, true), tag(1154, 205, "WebSocket", C.violet),
    arrow([[707, 453], [707, 463], [1150, 463], [1150, 375], [1240, 375]], C.violet, true), tag(1150, 438, "HTTPS", C.violet),
    arrow([[822, 386], [838, 386]], C.amber),
    arrow([[953, 299], [953, 319]], C.amber),
    arrow([[830, 585], [830, 605]], C.green),

    rect(40, 778, 1520, 92),
    text(64, 810, "If something fails", 18, C.ink, 800),
    ...[["Live conversation", 64], ["Simple mic + Gemini text", 400], ["Typed command", 780], ["Offline rules (no AI, no key)", 1100]]
      .map(([label, x], i) => rect(x, 824, i === 3 ? 320 : 260, 32, i === 3 ? C.soft : C.violetSoft, i === 3 ? C.teal : C.violet, 16) +
        text(x + (i === 3 ? 160 : 130), 845, label, 15, C.ink, 700, "middle")),
    arrow([[330, 840], [394, 840]]), arrow([[666, 840], [774, 840]]), arrow([[1046, 840], [1094, 840]]),
  ].join(""));

// ------------------------------------------------------------------ workflow
const lanes = [["Shop owner", 150, C.ink], ["App (browser)", 520, C.teal], ["Backend", 920, C.ink], ["Gemini Live", 1360, C.violet]];
const [O, A, B, G] = lanes.map((l) => l[1]);
const steps = [
  [O, A, "1  Taps the mic and says: “Add 500 credit to Ramesh”", C.ink],
  [A, B, "2  Streams the audio", C.teal],
  [B, G, "3  Relays audio, with shop names and the safety rules", C.violet],
  [G, B, "4  Calls shop_action(add_credit, Ramesh, 500)", C.violet],
  [B, A, "5  Checks name and amount, sends a proposal", C.amber],
  [A, O, "6  Confirm card: “Add ₹500 credit to Ramesh Kumar?”", C.teal],
  [G, O, "7  Gemini asks the same question aloud (mic ignored while it speaks)", C.violet],
  [O, B, "8  Says “yes” (or taps Confirm)", C.ink],
  [G, B, "9  Calls confirm_action()", C.violet],
  [B, A, "10  Allows it only if a clear yes was heard", C.amber],
  [A, B, "11  Saves through the REST API: ledger entry, screens refresh", C.green],
  [G, O, "12  “Done. Ramesh now owes ₹1,750.”", C.violet],
];
const workflow = svg(1600, 940, "Kanakku Pillai: one voice entry, start to finish",
  "Nothing is written before step 11. Without a clear yes at step 10, nothing is written at all.",
  [
    ...lanes.map(([name, x, color]) => rect(x - 110, 104, 220, 44, color, color, 12) + text(x, 133, name, 18, "#fff", 700, "middle") +
      `<path d="M${x} 148V905" stroke="${C.line}" stroke-width="2" stroke-dasharray="5 7"/>`),
    rect(40, 668, 1520, 120, C.amberSoft, "#fcd34d", 14, 'opacity="0.55"'),
    ...steps.map(([from, to, label, color], i) => {
      const y = 190 + i * 62;
      const mid = (from + to) / 2;
      const w = label.length * 8 + 24;
      const x = Math.max(44, Math.min(mid - w / 2, 1556 - w));
      return arrow([[from, y], [to, y]], color) + rect(x, y - 33, w, 26, "#fff", C.line, 8) +
        text(x + w / 2, y - 15, label, 15, C.ink, 600, "middle");
    }),
    text(1545, 784, "safety gate", 14, C.amber, 800, "end"),
  ].join(""));

const browser = await chromium.launch({ channel: "chrome" });
for (const [name, drawing, width, height] of [["architecture", architecture, 1600, 900], ["workflow", workflow, 1600, 940]]) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  await page.setContent(`<style>html,body{margin:0}</style>${drawing}`);
  await page.screenshot({ path: join(here, `${name}.png`) });
  await page.close();
}
await browser.close();
console.log("drawn");
