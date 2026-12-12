// "Kanakku" heard in anyone's voice, with no teaching. The microphone stays on this computer: each short burst of
// speech (a word, or a short sentence said on its own) is sent to this shop's own backend, where a small offline
// speech recogniser writes it down and checks for the wake word. Long conversations are never sent.

import { api } from "./api";

const RATE = 16_000;
const HOP = 160; // 10 ms

// ---------------------------------------------------------------- finding short bursts of speech
/** Fed 10 ms at a time; hands back each separate burst of speech, such as one word said on its own. */
export class Bursts {
  private noise = -60;
  private quietFrames = 0;
  private loudRun = 0;
  private speaking = false;
  private kept: Float32Array[] = [];
  private recent: Float32Array[] = [];
  private seen = 0;

  constructor(private onBurst: (samples: Float32Array) => void, private onLevel: (level: number) => void = () => {},
    private longest = 250) {} // in 10 ms frames: longer is a conversation, not someone calling the assistant

  push(frame: Float32Array) {
    let power = 0;
    for (const s of frame) power += s * s;
    const db = 10 * Math.log10(power / frame.length + 1e-10);
    this.onLevel(Math.min(1, Math.max(0, (db - this.noise) / 30)));
    if (this.seen++ < 20) this.noise = this.seen === 1 ? db : Math.min(this.noise, db) * 0.5 + db * 0.5;
    if (!this.speaking) {
      this.recent.push(frame);
      if (this.recent.length > 15) this.recent.shift();
      this.loudRun = db > this.noise + 12 ? this.loudRun + 1 : 0;
      if (this.loudRun >= 3) {
        this.speaking = true;
        this.kept = [...this.recent];
        this.quietFrames = 0;
      } else {
        this.noise = db < this.noise ? 0.8 * this.noise + 0.2 * db : 0.995 * this.noise + 0.005 * db;
      }
      return;
    }
    this.kept.push(frame);
    this.quietFrames = db < this.noise + 6 ? this.quietFrames + 1 : 0;
    if (this.kept.length > this.longest) {
      // a whole sentence, not a word on its own: wait for it to finish, then start afresh
      if (this.quietFrames >= 30) this.reset();
      return;
    }
    if (this.quietFrames >= 30) {
      const burst = this.kept.slice(0, this.kept.length - 25);
      this.reset();
      if (burst.length >= 25) this.onBurst(join(burst));
    }
  }

  private reset() {
    this.speaking = false;
    this.kept = [];
    this.recent = [];
    this.loudRun = 0;
    this.quietFrames = 0;
  }
}

function join(frames: Float32Array[]): Float32Array {
  const all = new Float32Array(frames.reduce((s, f) => s + f.length, 0));
  let at = 0;
  for (const f of frames) {
    all.set(f, at);
    at += f.length;
  }
  return all;
}

// ---------------------------------------------------------------- the microphone
type Mic = { stop: () => void };

async function microphone(onFrame: (frame: Float32Array) => void): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  });
  const audio = new AudioContext({ sampleRate: RATE });
  await audio.audioWorklet.addModule("/pcm-worklet.js");
  const worklet = new AudioWorkletNode(audio, "pcm-capture");
  worklet.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    const pcm = new Int16Array(event.data);
    for (let start = 0; start + HOP <= pcm.length; start += HOP) {
      onFrame(Float32Array.from(pcm.subarray(start, start + HOP), (s) => s / 0x7fff));
    }
  };
  audio.createMediaStreamSource(stream).connect(worklet);
  await audio.resume();
  return {
    stop: () => {
      worklet.port.onmessage = null;
      stream.getTracks().forEach((track) => track.stop());
      void audio.close();
    },
  };
}

/** Listens until someone says "Kanakku". `rest` is anything said straight after it ("Kanakku, add 50 to Ramesh"). */
export function listenForKanakku(onWake: (rest: string) => void, onBlocked: (reason: string) => void,
  onHeard: (words: string) => void = () => {}) {
  let stopped = false;
  let mic: Mic | undefined;
  let busy = false; // one burst at a time; while one is being checked, the next is skipped
  const bursts = new Bursts((samples) => {
    if (stopped || busy || samples.length > RATE * 4.5) return;
    busy = true;
    const pcm = Int16Array.from(samples, (s) => Math.max(-1, Math.min(1, s)) * 0x7fff);
    api.wake(pcm).then(
      (result) => {
        busy = false;
        if (stopped) return;
        if (result.heard) onHeard(result.heard);
        if (result.woke) {
          stop();
          onWake(result.rest);
        }
      },
      () => {
        busy = false;
      },
    );
  }, undefined, 420);
  function stop() {
    stopped = true;
    mic?.stop();
  }
  microphone((frame) => !stopped && bursts.push(frame)).then(
    (opened) => (stopped ? opened.stop() : (mic = opened)),
    (error: Error) => !stopped && onBlocked(error.name === "NotFoundError" ? "audio-capture" : "not-allowed"),
  );
  return { stop };
}
