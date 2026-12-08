// The sign-in token, kept in this browser.

const STORE = "kp-token";
const listeners = new Set<() => void>();

export const token = () => globalThis.localStorage?.getItem(STORE) ?? "";

export function setToken(value: string) {
  if (value) localStorage.setItem(STORE, value);
  else localStorage.removeItem(STORE);
  listeners.forEach((listener) => listener());
}

export function onTokenChange(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
