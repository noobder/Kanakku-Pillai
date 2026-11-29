// The browser engine (Web Speech API + speechSynthesis). The app uses it through voice.ts.

import { languageInfo, STRINGS, type Lang } from "./i18n";
import { romanizeTamil } from "./romanize";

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
  stop(): void;
  abort(): void;
}

type RecognitionClass = new () => Recognition;

function recognitionClass(): RecognitionClass | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const speechSupported = () => Boolean(recognitionClass());

export interface ListenOptions {
  lang: Lang;
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
  /** Called once when listening ends, with everything that was heard ("" if nothing). */
  onDone: (text: string) => void;
}

export interface Listening {
  stop: () => void; // finish and deliver what was heard
  abort: () => void; // discard silently
}

export function listen({ lang, onTranscript, onError, onDone }: ListenOptions): Listening | null {
  const messages = STRINGS[lang].voice;
  const Recognizer = recognitionClass();
  if (!Recognizer) {
    onError(messages.unsupported);
    return null;
  }
  const rec = new Recognizer();
  rec.lang = languageInfo(lang).speech;
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;

  let heard = "";
  let aborted = false;
  rec.onresult = (event) => {
    heard = Array.from(event.results, (result) => result[0].transcript).join(" ").trim();
    onTranscript(heard);
  };
  rec.onerror = (event) => {
    if (event.error === "aborted") return;
    const known: Record<string, string> = {
      "not-allowed": messages.notAllowed,
      "service-not-allowed": messages.notAllowed,
      "no-speech": messages.noSpeech,
      "audio-capture": messages.noMic,
      network: messages.network,
    };
    onError(known[event.error] ?? messages.other(event.error));
  };
  rec.onend = () => {
    if (!aborted) onDone(heard);
  };
  try {
    rec.start();
  } catch {
    onError(messages.startFailed);
    return null;
  }
  return {
    stop: () => rec.stop(),
    abort: () => {
      aborted = true;
      rec.abort();
    },
  };
}

const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
synth?.getVoices(); // voices load lazily; ask early

const tag = (voice: SpeechSynthesisVoice) => voice.lang.replace("_", "-").toLowerCase();

/** A voice that can read this language, preferring the Indian one. */
function pickVoice(lang: Lang): SpeechSynthesisVoice | undefined {
  const voices = synth?.getVoices() ?? [];
  return (
    voices.find((v) => tag(v) === languageInfo(lang).speech.toLowerCase()) ??
    voices.find((v) => tag(v).startsWith(lang))
  );
}

export function stopSpeaking() {
  synth?.cancel();
}

/** Speaks `text`; resolves when finished (or after a safety timeout). */
export function speak(text: string, lang: Lang, onNoTamilVoice: () => void): Promise<void> {
  if (!synth) return Promise.resolve();
  synth.cancel();
  let words = text;
  let voice = pickVoice(lang);
  let spoken = languageInfo(lang).speech;
  // No Tamil voice installed: an Indian English voice reads the Tamil in English letters.
  if (lang === "ta" && !voice && synth.getVoices().length) {
    voice = pickVoice("en");
    spoken = "en-IN";
    words = romanizeTamil(text);
    onNoTamilVoice();
  }
  const utterance = new SpeechSynthesisUtterance(words);
  if (voice) utterance.voice = voice;
  utterance.lang = voice?.lang ?? spoken;
  utterance.rate = 0.95;
  return new Promise((resolve) => {
    // Chrome sometimes never fires "end".
    const timer = window.setTimeout(resolve, 2000 + words.length * 120);
    const finish = () => {
      window.clearTimeout(timer);
      resolve();
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    synth.speak(utterance);
  });
}
