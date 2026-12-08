// The last thing that went wrong with Gemini, shown at the top of every screen until it works again.

import { useSyncExternalStore } from "react";

let problem = "";
const listeners = new Set<() => void>();

export function setGeminiProblem(next: string) {
  if (next === problem) return;
  problem = next;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useGeminiProblem = () => useSyncExternalStore(subscribe, () => problem);
