// The owner's Gemini key, kept only in this browser and sent to our backend with each command.

const STORE = "dd-gemini-key";
const listeners = new Set<() => void>();

export const geminiKey = () => globalThis.localStorage?.getItem(STORE) ?? "";

export function setGeminiKey(key: string) {
  if (key) localStorage.setItem(STORE, key);
  else localStorage.removeItem(STORE);
  listeners.forEach((listener) => listener());
}

export function onGeminiKeyChange(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
