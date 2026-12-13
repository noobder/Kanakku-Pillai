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
      else if (this.kept.length > this.longest * 3) {
        // Never quiet again for this long: the room got louder (a fan, a TV), not one long sentence. Take the new
        // sound as the background, or "quiet" would never come and the wake word would stop working for good.
        this.noise = Math.max(this.noise, db - 3);
        this.reset();
      }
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

async function microphone(onFrame: (frame: Float32Array) => void, onLost: () => void = () => {}): Promise<Mic> {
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
  // The browser can suspend the sound (the computer slept, another tab took the microphone) or end the
  // microphone (unplugged, permission changed). Either way the frames stop: say so, to start again.
  let lost = false;
  const lose = () => {
    if (!lost) {
      lost = true;
      onLost();
    }
  };
  stream.getTracks().forEach((track) => track.addEventListener("ended", lose));
  audio.onstatechange = () => {
    if (audio.state === "suspended") void audio.resume().catch(lose);
    if (audio.state === "closed") lose();
  };
  return {
    stop: () => {
      lost = true;
      audio.onstatechange = null;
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
  let lastFrame = Date.now();
  // The assistant's own last words can still be coming out of the speaker when listening starts: let them finish.
  const from = Date.now() + 2000;
  const bursts = new Bursts((samples) => {
    if (stopped || busy || samples.length > RATE * 4.5 || Date.now() < from) return;
    busy = true;
    const pcm = Int16Array.from(samples, (s) => Math.max(-1, Math.min(1, s)) * 0x7fff);
    // A check that never answers must not keep `busy` set for ever: give up on it after a few seconds.
    const giveUp = new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("slow")), 8000));
    Promise.race([api.wake(pcm), giveUp]).then(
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
  let watchdog = 0;
  function stop() {
    stopped = true;
    window.clearInterval(watchdog);
    mic?.stop();
  }
  let opening = false;
  function open() {
    if (stopped || opening) return;
    opening = true;
    mic?.stop();
    mic = undefined;
    lastFrame = Date.now();
    microphone((frame) => {
      lastFrame = Date.now();
      if (!stopped) bursts.push(frame);
    }, () => window.setTimeout(open, 500)).then(
      (opened) => {
        opening = false;
        if (stopped) opened.stop();
        else mic = opened;
      },
      (error: Error) => {
        opening = false;
        if (!stopped) onBlocked(error.name === "NotFoundError" ? "audio-capture" : "not-allowed");
      },
    );
  }
  open();
  // No sound frames for a while although the tab is open: the microphone went away quietly. Open it again.
  watchdog = window.setInterval(() => {
    if (!stopped && !document.hidden && mic && Date.now() - lastFrame > 4000) open();
  }, 2000);
  return { stop };
}
