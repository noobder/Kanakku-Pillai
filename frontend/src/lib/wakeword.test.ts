import { describe, expect, it } from "vitest";
import { Bursts } from "./wakeword";

const RATE = 16_000;
let seed = 7;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.004;

/** A made-up word: a voice whose pitch and "vowel" glide along a path, said at some speed and loudness. */
function word(path: [number, number][], seconds: number, loud = 0.4): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / out.length;
    const step = Math.min(path.length - 2, Math.floor(t * (path.length - 1)));
    const k = t * (path.length - 1) - step;
    const pitch = path[step][0] * (1 - k) + path[step + 1][0] * k;
    const formant = path[step][1] * (1 - k) + path[step + 1][1] * k;
    phase += (2 * Math.PI * pitch) / RATE;
    let sample = 0;
    for (let h = 1; h <= 12; h++) sample += Math.sin(h * phase) / (1 + ((h * pitch - formant) / 300) ** 2);
    out[i] = loud * 0.2 * sample + noise();
  }
  return out;
}

const KANAKKU: [number, number][] = [[140, 700], [150, 1100], [135, 500], [160, 1500], [130, 400]];
const OTHER: [number, number][] = [[200, 2200], [180, 300], [210, 2600], [190, 900], [220, 2000]];

describe("cutting speech into bursts for the wake word", () => {
  const quiet = (seconds: number) => Float32Array.from({ length: seconds * RATE }, noise);
  const listen = (longest?: number) => {
    const heard: number[] = [];
    const bursts = new Bursts((samples) => heard.push(samples.length / RATE), undefined, longest);
    const feed = (audio: Float32Array) => {
      for (let i = 0; i + 160 <= audio.length; i += 160) bursts.push(audio.subarray(i, i + 160));
    };
    return { heard, feed };
  };

  it("cuts a word said on its own out of the quiet around it, and skips a long sentence", () => {
    const { heard, feed } = listen();
    feed(quiet(0.6));
    feed(word(KANAKKU, 0.6));
    feed(quiet(0.8));
    expect(heard).toHaveLength(1);
    expect(heard[0]).toBeGreaterThan(0.5);
    expect(heard[0]).toBeLessThan(0.9);
    feed(word([...OTHER, ...KANAKKU, ...OTHER, ...KANAKKU, ...OTHER], 4));
    feed(quiet(0.8));
    expect(heard).toHaveLength(1);
  });

  it("with a longer limit, keeps a short sentence that starts with the word", () => {
    const { heard, feed } = listen(420);
    feed(quiet(0.6));
    feed(word([...KANAKKU, ...OTHER], 3));
    feed(quiet(0.8));
    expect(heard).toHaveLength(1);
    expect(heard[0]).toBeGreaterThan(2.9);
    feed(word([...OTHER, ...KANAKKU, ...OTHER], 6));
    feed(quiet(0.8));
    expect(heard).toHaveLength(1); // a conversation is never sent
  });
});
