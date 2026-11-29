// The only voice module the rest of the app uses: listen(language) and speak(text, language).
// It uses the browser's own speech recognition and installed/online voices.

import type { Lang } from "./i18n";
import * as browser from "./speech";

export type Notice = "noTamilVoice";
export type { Listening } from "./speech";

const noticeListeners = new Set<(notice: Notice) => void>();

export function onNotice(listener: (notice: Notice) => void) {
  noticeListeners.add(listener);
  return () => void noticeListeners.delete(listener);
}

let tamilHintShown = false;

export const stopSpeaking = browser.stopSpeaking;
export const listeningSupported = browser.speechSupported;

/** Speaks `text` in `language`; resolves when finished. */
export function speak(text: string, language: Lang): Promise<void> {
  if (!text) return Promise.resolve();
  return browser.speak(text, language, () => {
    if (!tamilHintShown) noticeListeners.forEach((listener) => listener("noTamilVoice"));
    tamilHintShown = true;
  });
}

export interface ListenHandlers {
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
  /** Called once when listening ends, with everything that was heard ("" if nothing). */
  onDone: (text: string) => void;
}

export function listen(language: Lang, handlers: ListenHandlers): browser.Listening | null {
  browser.stopSpeaking(); // otherwise the mic hears our own voice
  return browser.listen({ lang: language, ...handlers });
}
