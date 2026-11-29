import { describe, expect, it, vi } from "vitest";
import { romanizeTamil } from "./romanize";
import * as browser from "./speech";
import * as voice from "./voice";

vi.mock("./speech", () => ({
  speak: vi.fn(async (_text: string, _lang: string, noTamil: () => void) => noTamil()),
  stopSpeaking: vi.fn(),
  listen: vi.fn(() => ({ stop: vi.fn(), abort: vi.fn() })),
  speechSupported: () => true,
}));

describe("voice", () => {
  it("shows the missing Tamil voice hint only once", async () => {
    const notices: string[] = [];
    voice.onNotice((n) => notices.push(n));
    await voice.speak("வணக்கம்", "ta");
    await voice.speak("வணக்கம்", "ta");
    expect(notices).toEqual(["noTamilVoice"]);
    expect(browser.speak).toHaveBeenCalledTimes(2);
  });

  it("says nothing for empty text", async () => {
    vi.mocked(browser.speak).mockClear();
    await voice.speak("", "en");
    expect(browser.speak).not.toHaveBeenCalled();
  });

  it("stops our own speech before listening in the chosen language", () => {
    voice.listen("hi", { onTranscript: vi.fn(), onError: vi.fn(), onDone: vi.fn() });
    expect(browser.stopSpeaking).toHaveBeenCalled();
    expect(browser.listen).toHaveBeenCalledWith(expect.objectContaining({ lang: "hi" }));
  });
});

describe("romanizeTamil", () => {
  it.each([["ரமேஷ்", "ramesh"], ["கடன்", "katan"], ["ரூபாய் 520", "roopaay 520"], ["Sugar 10", "Sugar 10"]])(
    "%s -> %s",
    (tamil, latin) => expect(romanizeTamil(tamil)).toBe(latin),
  );
});
