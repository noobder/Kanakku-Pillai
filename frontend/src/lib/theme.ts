import { useSyncExternalStore } from "react";

export type Theme = "dark" | "light";

const STORE = "kp-theme";
const listeners = new Set<() => void>();
let current: Theme = localStorage.getItem(STORE) === "light" ? "light" : "dark";

function apply() {
  document.documentElement.dataset.theme = current;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", current === "light" ? "#eef1f5" : "#101418");
}
apply(); // before the first paint, so the wrong colours never flash

export function setTheme(next: Theme) {
  const change = () => {
    current = next;
    localStorage.setItem(STORE, next);
    apply();
    listeners.forEach((listener) => listener());
  };
  // Cross-fade the whole screen where the browser can.
  if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(change);
  else change();
}

export const useTheme = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => current,
  );
