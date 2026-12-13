
// Hands-free only: Chrome's recogniser waits for the wake word "Kanakku". Everything said after it goes to Gemini.
import { languageInfo, type Lang } from "./i18n";
import { callWord } from "./names";

// SpeechRecognition is not in TypeScript's DOM types.
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  processLocally?: boolean; // Chrome 139+: recognise on this computer, without Google's speech servers
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}

type LocalOptions = { langs: string[]; processLocally: boolean };
interface RecognitionClass {
  new (): Recognition;
  available?: (options: LocalOptions) => Promise<string>;
  install?: (options: LocalOptions) => Promise<boolean>;
}

let onDevice = false; // once Google's servers could not be reached and this computer can do it itself

/** Chrome normally sends the sound to Google. If that fails, newer Chrome can listen on the device instead. */
async function tryOnDevice(Recognizer: RecognitionClass, lang: string): Promise<boolean> {
  try {
    const options = { langs: [lang], processLocally: true };
    const state = await Recognizer.available?.(options);
    if (state === "available") return true;
    if (state === "downloadable" || state === "downloading") return Boolean(await Recognizer.install?.(options));
  } catch {
    // not supported: stay with the network
  }
  return false;
}

function recognitionClass(): RecognitionClass | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const wakeSupported = () => Boolean(recognitionClass());

const WAKE = /\b(hello|hey|ok|okay) shop\b|\b[ck][aou]n+[aeiou]?[ck]+h?(u|oo|o|a|y)?\b|\b(can|con|kun) ?a? ?(coup|ku|koo|cool|cook|q)\b|\bkanna ?(ku|kku)\b|(ஹலோ|ஹே) ?(ஷாப்|சாப்)|(हेलो|हैलो|हे) ?शॉप|[क](न|ण|न्न|ण्ण)(क्क|क)(ु|ू)|கணக்கு|கனக்கு|கண்ணக்கு|கணக்|கனக்|கண்ணக்|கன்னக்/i;

const STOP = new Set([
  "stop", "stop kanakku", "bye", "bye kanakku", "nandri", "thank you kanakku",
  "बस", "रुको", "बंद करो", "நன்றி", "நிறுத்து", "போதும்",
]);

// Spellings that sound the same, so "Laxmi" heard for "Lakshmi" still wakes it.
const sound = (word: string) => word.toLowerCase().replace(/ksh|ks/g, "x").replace(/sh/g, "s").replace(/aa/g, "a")
  .replace(/ee/g, "i").replace(/oo/g, "u").replace(/w/g, "v").replace(/([tdbp])h/g, "$1").replace(/y/g, "i");

const GREETING = new Set(["hey", "hi", "hello", "ok", "okay", "oh"]);

/** The opening word, and the next one if the first was a greeting ("Hey Lakshmi"). */
const opening = (text: string) => {
  const words = text.trim().toLowerCase().split(/[\s,.!?।]+/).filter(Boolean);
  return GREETING.has(words[0] ?? "") ? words.slice(0, 2) : words.slice(0, 1);
};

/** Without a name: "Kanakku" or "Hello shop". Once the owner has named the assistant, only that name at the start
 * of a sentence (or the full "Kanakku Pillai"): "kanakku" alone is an everyday word in a shop. */
export const isWakeWord = (text: string) => {
  const word = callWord();
  if (!word) return WAKE.test(text);
  if (/\b[ck][aou]n+[aeiou]?[ck]+h?(u|oo|o)?\s+p[ie]l+a?i\b/i.test(text)) return true;
  return opening(text).some((w) => sound(w) === sound(word));
};

/** True only when the whole sentence is a goodbye, so "stop selling sugar" is not one. */
export const isStopWord = (text: string) =>
  STOP.has(text.toLowerCase().replace(/[.,!?।"']/g, "").replace(/\s+/g, " ").trim());

export function listenForWake(lang: Lang, onWake: () => void, onBlocked: (reason: string) => void, onHeard: (text: string) => void = () => {}) {
  const Recognizer = recognitionClass();
  let stopped = !Recognizer;
  let current: InstanceType<NonNullable<typeof Recognizer>> | undefined;
  let timer = 0;
  let alive = Date.now(); // the recogniser's last sign of life: a result, an error or an end
  let watchdog = 0;

  function stop() {
    stopped = true;
    window.clearTimeout(timer);
    window.clearInterval(watchdog);
    current?.abort();
  }

  // Chrome sometimes stops listening without telling (no result, no end event) after some minutes. If it has been
  // silent for a minute, start a fresh recogniser.
  watchdog = window.setInterval(() => {
    if (stopped || document.hidden || Date.now() - alive < 60_000) return;
    alive = Date.now();
    const old = current;
    current = undefined;
    if (old) {
      old.onend = null;
      old.abort();
    }
    again(100);
  }, 10_000);

  // The browser ends recognition after a while, so keep starting it again.
  function again(delay: number) {
    window.clearTimeout(timer);
    if (!stopped) timer = window.setTimeout(start, delay);
  }

  function start() {
    if (stopped || !Recognizer) return;
    if (document.hidden) return again(1000); // never listen from a hidden tab
    let delay = 300;
    const rec = new Recognizer();
    current = rec;
    rec.lang = languageInfo(lang).speech;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 5; // an unusual word is often only the second or third guess
    if (onDevice) rec.processLocally = true;
    alive = Date.now();
    rec.onresult = (event) => {
      alive = Date.now();
      if (stopped) return;
      const results = Array.from(event.results);
      const latest = results[results.length - 1];
      if (latest) onHeard(latest[0].transcript);
      // Only the recogniser's best two guesses: the fifth guess for any sentence is often something like the word.
      if (!results.some((r) => Array.from(r).slice(0, 2).some((guess) => isWakeWord(guess.transcript)))) return;
      stop();
      onWake();
    };
    rec.onerror = (event) => {
      alive = Date.now();
      if (["not-allowed", "service-not-allowed", "audio-capture"].includes(event.error)) {
        stop();
        onBlocked(event.error);
      } else if (event.error === "network" && !onDevice) {
        delay = 5000;
        onHeard("(Chrome cannot reach Google's speech service: trying on this computer…)");
        void tryOnDevice(Recognizer, rec.lang).then((local) => {
          onDevice = local;
          onHeard(local ? "(listening on this computer)" : "(wake word needs Chrome with internet; tap the bot instead)");
          if (local) again(100);
        });
      } else if (event.error === "network") {
        delay = 5000;
      }
    };
    rec.onend = () => {
      alive = Date.now();
      again(delay);
    };
    try {
      rec.start();
    } catch {
      again(1000);
    }
  }

  start();
  return { stop };
}

/** A short tone: "I heard you, go on". */
export function beep() {
  try {
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = 880;
    volume.gain.value = 0.15;
    tone.connect(volume).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + 0.15);
    tone.onended = () => void audio.close();
  } catch {
    // no sound is fine
  }
}
