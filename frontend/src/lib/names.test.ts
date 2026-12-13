import { afterEach, describe, expect, it } from "vitest";
import { STRINGS } from "./i18n";
import { callWord, localName, setBotName, setNameForms, withBotName } from "./names";
import { isWakeWord } from "./wake";

afterEach(() => {
  setNameForms({});
  setBotName("");
});

describe("names in the chosen language's script", () => {
  it("shows a known name, and names inside a sentence, in that script", () => {
    setNameForms({ "Ramesh Kumar": "रमेश कुमार", Rice: "चावल" });
    expect(localName("Ramesh Kumar")).toBe("रमेश कुमार");
    expect(localName("2 kg Rice")).toBe("2 kg चावल");
    expect(localName("Price")).toBe("Price"); // whole names only
    expect(localName("₹500")).toBe("₹500");
  });

  it("every translated sentence uses it", () => {
    setNameForms({ "Ramesh Kumar": "रमेश कुमार" });
    expect(STRINGS.hi.activityUdhaar("Ramesh Kumar")).toBe("रमेश कुमार को उधार");
  });

  it("with nothing loaded, names stay as stored", () => {
    expect(STRINGS.en.activityUdhaar("Ramesh Kumar")).toBe("Credit to Ramesh Kumar");
  });
});

describe("the assistant's name", () => {
  it("is Kanakku Pillai until the owner names it", () => {
    expect(callWord()).toBe("");
    expect(withBotName(STRINGS.en.talkTitle)).toBe("Talk with Kanakku Pillai");
  });

  it("uses the owner's name in sentences and to wake it", () => {
    setBotName("Lakshmi");
    expect(callWord()).toBe("Lakshmi");
    expect(withBotName(STRINGS.en.talkTitle)).toBe("Talk with Lakshmi");
    expect(withBotName(STRINGS.hi.talkTitle)).toBe("Lakshmi से बात करें");
    expect(withBotName(STRINGS.en.handsFreeHint)).toContain("“Lakshmi”");
    expect(isWakeWord("Laxmi, add 50 to Ramesh")).toBe(true);
    expect(isWakeWord("Kanakku Pillai, show sales")).toBe(true); // the full default name still works
    expect(isWakeWord("Kanakku")).toBe(false); // alone it is an everyday word ("accounts")
    expect(isWakeWord("கணக்கு பாரு")).toBe(false);
    expect(isWakeWord("and then Lakshmi said")).toBe(false);
    setBotName("Hema");
    expect(isWakeWord("Hema, show sales")).toBe(true);
    expect(isWakeWord("hey Hema")).toBe(true);
    expect(isWakeWord("Emma")).toBe(false);
    expect(isWakeWord("give it to Hema")).toBe(false);
  });
});
