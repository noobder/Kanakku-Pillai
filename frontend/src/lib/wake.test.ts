import { describe, expect, it } from "vitest";
import { isStopWord, isWakeWord } from "./wake";

describe("wake word", () => {
  it.each(["Kanakku", "hey kanaku", "Kannakku, add credit", "kanaka", "kanak", "canaccu", "can a coup", "कनक्कु", "கணக்கு"])("wakes on %s", (text) => {
    expect(isWakeWord(text)).toBe(true);
  });
  it.each(["connect the call", "can you add rice", "कनक ने 200 दिए", "Ramesh ne 200 diye"])("ignores %s", (text) => {
    expect(isWakeWord(text)).toBe(false);
  });
  it("ends only on a sentence that is just a goodbye", () => {
    expect(["Stop.", "Nandri", "நன்றி", "बस।"].every(isStopWord)).toBe(true);
    expect(isStopWord("stop selling sugar")).toBe(false);
  });
});
