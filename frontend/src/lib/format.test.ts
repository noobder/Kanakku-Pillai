import { describe, expect, it } from "vitest";
import { dayLabel, inr, whatsappUrl } from "./format";
import { LANGUAGES, STRINGS } from "./i18n";

describe("format", () => {
  it("uses Indian digit grouping", () => {
    expect(inr(125000)).toBe("₹1,25,000");
    expect(inr(520.5)).toBe("₹520.5");
  });

  it("names today and other days", () => {
    expect(dayLabel("2020-01-06", "en-IN", "Today")).toBe("Mon");
    const now = new Date();
    const iso = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    expect(dayLabel(iso, "ta-IN", "இன்று")).toBe("இன்று");
  });

  it.each(LANGUAGES.map((l) => l.code))("builds a reminder in %s with the amount", (lang) => {
    const url = whatsappUrl("919888800003", STRINGS[lang].reminder("Sharma ji", inr(860)));
    expect(url.startsWith("https://wa.me/919888800003?text=")).toBe(true);
    const message = decodeURIComponent(url.split("?text=")[1]);
    expect(message).toContain("Sharma ji");
    expect(message).not.toContain("ji जी");
    expect(message).toContain("₹860");
  });
});
