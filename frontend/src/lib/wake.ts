
// Hands-free only: Chrome's recogniser waits for the wake word "Kanakku". Everything said after it goes to Gemini.
import { languageInfo, type Lang } from "./i18n";

// SpeechRecognition is not in TypeScript's DOM types.
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}

function recognitionClass(): (new () => Recognition) | undefined {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const wakeSupported = () => Boolean(recognitionClass());

const WAKE = /\b(hello|hey|ok|okay) shop\b|\b[ck][au]n+[au]?[ck]+h?(u|oo|o|a)?\b|\bcan a (coup|ku)\b|(ஹலோ|ஹே) ?(ஷாப்|சாப்)|(हेलो|हैलो|हे) ?शॉप|[क](न|ण|न्न|ण्ण)(क्क|क)(ु|ू)|கணக்கு|கனக்கு|கண்ணக்கு|கணக்/i;

const STOP = new Set([
  "stop", "stop kanakku", "bye", "bye kanakku", "nandri", "thank you kanakku",
  "बस", "रुको", "बंद करो", "நன்றி", "நிறுத்து", "போதும்",
]);

export const isWakeWord = (text: string) => WAKE.test(text);

/** True only when the whole sentence is a goodbye, so "stop selling sugar" is not one. */
export const isStopWord = (text: string) =>
  STOP.has(text.toLowerCase().replace(/[.,!?।"']/g, "").replace(/\s+/g, " ").trim());

export function listenForWake(lang: Lang, onWake: () => void, onBlocked: (reason: string) => void, onHeard: (text: string) => void = () => {}) {
  const Recognizer = recognitionClass();
  let stopped = !Recognizer;
  let current: InstanceType<NonNullable<typeof Recognizer>> | undefined;
  let timer = 0;

  function stop() {
    stopped = true;
    window.clearTimeout(timer);
    current?.abort();
  }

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
    rec.onresult = (event) => {
      if (stopped) return;
      const results = Array.from(event.results);
      const latest = results[results.length - 1];
      if (latest) onHeard(latest[0].transcript);
      if (!results.some((r) => Array.from(r).some((guess) => isWakeWord(guess.transcript)))) return;
      stop();
      onWake();
    };
    rec.onerror = (event) => {
      if (["not-allowed", "service-not-allowed", "audio-capture"].includes(event.error)) {
        stop();
        onBlocked(event.error);
      } else if (event.error === "network") {
        delay = 5000;
        onHeard("(no internet for the wake word)");
      }
    };
    rec.onend = () => again(delay);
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
