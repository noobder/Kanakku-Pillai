// Names in the chosen language's script, and the assistant's name chosen by the owner.
//
// The shop's records keep one name for each customer and product. The backend writes how each is spelt in English,
// Hindi and Tamil (GET /names); this module holds the spellings for the current language. Every sentence in
// i18n.ts passes its words through localName, so "Credit to Ramesh Kumar" becomes "रमेश कुमार को उधार" on a
// Hindi screen. Anything that is not a known name is left as it is.

let forms: Record<string, string> = {};
let pattern: RegExp | null = null;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function setNameForms(next: Record<string, string>) {
  forms = next;
  const names = Object.keys(next).filter((n) => n.trim().length >= 2).sort((a, b) => b.length - a.length);
  // whole names only: "Rice" must not change inside "Price"
  pattern = names.length ? new RegExp(`(?<![\\p{L}\\p{M}])(${names.map(escape).join("|")})(?![\\p{L}\\p{M}])`, "gu") : null;
}

/** The name (or a sentence containing names) written in the current language's script. */
export function localName(text: string | null | undefined): string {
  if (!text) return text ?? "";
  if (forms[text]) return forms[text];
  return pattern ? text.replace(pattern, (found) => forms[found] ?? found) : text;
}

export const DEFAULT_BOT = "Kanakku Pillai";
let bot = DEFAULT_BOT;

export function setBotName(name: string | null | undefined) {
  bot = (name ?? "").trim() || DEFAULT_BOT;
}

export const botName = () => bot;

/** The first word of the assistant's name, said to wake it ("" when it is the default, "Kanakku"). */
export function callWord(): string {
  const first = bot.split(/\s+/)[0] ?? "";
  return bot === DEFAULT_BOT || /^kanakk?u$/i.test(first) ? "" : first;
}

// How the default name is written in each language's sentences.
const DEFAULT_FORMS = ["Kanakku Pillai", "कणक्कु पिल्लै", "கணக்குப் பிள்ளை", "கணக்கு பிள்ளை"];

/** A sentence about the assistant, with the owner's chosen name in place of the default one. */
export function withBotName(text: string): string {
  if (bot === DEFAULT_BOT) return text;
  let out = text;
  for (const form of DEFAULT_FORMS) out = out.split(form).join(bot);
  const word = callWord();
  return word ? out.replace(/“(Kanakku|कनक्कु|கணக்கு)”/g, `“${word}”`) : out;
}
