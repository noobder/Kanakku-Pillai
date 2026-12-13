// Records the customer's voice as a short 16 kHz mono WAV for Gemini, which hears and understands it in one step.
// Stops by itself after a pause once they have spoken, or after MAX_SECONDS. Nothing is kept on the phone.

const RATE = 16_000;
const MAX_SECONDS = 15;
const SPEECH = 0.02; // loudness that counts as speaking
const QUIET = 0.012;
const PAUSE_MS = 1300; // this long quiet after speaking ends the recording

export const canRecord = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof AudioContext !== "undefined";

export class VoiceRecorder {
  private context?: AudioContext;
  private stream?: MediaStream;
  private node?: ScriptProcessorNode;
  private chunks: Float32Array[] = [];
  private spoke = false;
  private quietSince = 0;
  private started = 0;
  private finished?: (wav: string) => void;
  private done = false;

  /** Starts listening; the promise gives the base64 WAV when the customer stops (or "" when nothing was said). */
  async record(): Promise<string> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    this.context = new AudioContext();
    const source = this.context.createMediaStreamSource(this.stream);
    this.node = this.context.createScriptProcessor(4096, 1, 1);
    this.started = performance.now();
    this.node.onaudioprocess = (event) => {
      const samples = new Float32Array(event.inputBuffer.getChannelData(0));
      this.chunks.push(samples);
      let sum = 0;
      for (const s of samples) sum += s * s;
      const loudness = Math.sqrt(sum / samples.length);
      const now = performance.now();
      if (loudness > SPEECH) { this.spoke = true; this.quietSince = 0; }
      else if (loudness < QUIET && this.spoke) this.quietSince ||= now;
      if ((this.spoke && this.quietSince && now - this.quietSince > PAUSE_MS) || now - this.started > MAX_SECONDS * 1000) this.stop();
    };
    source.connect(this.node);
    this.node.connect(this.context.destination);
    return new Promise((resolve) => { this.finished = resolve; });
  }

  /** Ends the recording now (tapping the mic again). */
  stop() {
    if (this.done) return;
    this.done = true;
    const from = this.context?.sampleRate ?? RATE;
    this.node?.disconnect();
    this.stream?.getTracks().forEach((track) => track.stop());
    void this.context?.close();
    this.finished?.(this.spoke ? toWav(this.chunks, from) : "");
  }
}

function toWav(chunks: Float32Array[], from: number): string {
  const length = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(length);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  // down to 16 kHz by averaging, enough for speech
  const step = from / RATE;
  const count = Math.floor(length / step);
  const pcm = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * step), end = Math.min(length, Math.floor((i + 1) * step));
    let sum = 0;
    for (let j = start; j < end; j++) sum += all[j];
    const value = Math.max(-1, Math.min(1, sum / Math.max(1, end - start)));
    pcm[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  const buffer = new ArrayBuffer(44 + pcm.byteLength);
  const view = new DataView(buffer);
  const text = (offset: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i)); };
  text(0, "RIFF"); view.setUint32(4, 36 + pcm.byteLength, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, pcm.byteLength, true);
  new Int16Array(buffer, 44).set(pcm);
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
