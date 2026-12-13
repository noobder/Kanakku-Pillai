// One speech-to-speech conversation: microphone -> our backend -> Gemini, and Gemini's voice back.

import { apiBaseUrl, type Intent, type View } from "./api";
import { token } from "./session";

export type LiveState = "connecting" | "listening" | "speaking" | "ended";
export type LiveProblem = "bad_key" | "quota" | "model" | "unavailable" | "ended" | "mic" | "idle";

export interface ToolResult {
  status: "needs_confirmation" | "saved" | "answer" | "not_possible" | "failed" | "updated";
  message: string;
}

export interface LiveHandlers {
  onState: (state: LiveState) => void;
  onTranscript: (who: "you" | "ai", text: string) => void;
  onTurnEnd: () => void;
  /** The whole turn again, with spoken numbers written as digits. */
  onFinal?: (who: "you" | "ai", text: string) => void;
  /** Gemini wants to change something: show the confirm card. */
  onProposal: (id: string, intent: Intent) => Promise<ToolResult>;
  /** The owner said yes (checked by the backend): save it. */
  onConfirm: (id: string, mode?: "cash" | "upi") => Promise<ToolResult>; // mode: said with the yes ("yes, UPI")
  onCancel: (id: string) => void;
  /** The owner corrected the name, number or code on the waiting card. */
  onCorrect?: (card: string, fields: { name?: string; phone?: string; code?: string }) => Promise<ToolResult>;
  /** Gemini is reading the books or the news to answer. */
  onLookup?: (what: string, detail: string) => void;
  /** Gemini put something on the big screen: figures from the books, for the planning board. */
  onShow?: (view: View) => void;
  onProblem: (problem: LiveProblem) => void;
  /** Practice call only: the salesperson stated a rate, or the call finished. */
  onRate?: (itemId: number, rate: number, note: string) => void;
  onCallEnded?: (agreed: boolean, summary: string) => void;
  /** Messages of other conversations (the customer's ordering page: cart, cards, done). */
  onEvent?: (message: { type: string; [key: string]: unknown }) => void;
}

/** Another conversation than the owner's: its address and first message (the customer's ordering page). */
export interface LiveTarget { url: string; start: Record<string, unknown> }

export interface Conversation {
  stop: () => void;
  /** Tell Gemini the owner used a button instead of speaking. */
  decided: (message: string) => void;
  /** Words already heard with the wake word ("Kanakku, add 50 to Ramesh"): sent as soon as Gemini is ready. */
  said: (text: string) => void;
  /** Any other message for the server (the ordering page: a tapped Yes, the cart changed by hand). */
  send: (message: object) => void;
}

const CONNECT_TIMEOUT_MS = 15_000;
const IDLE_MS = 90_000; // close a forgotten conversation instead of streaming for ever
const ECHO_TAIL_MS = 600; // keep ignoring the mic briefly after Gemini stops
// Interrupting: while Gemini speaks, the mic only hears its echo. Someone talking over it is clearly louder.
const BARGE_MIN_DB = -33; // never quieter than this
const BARGE_MARGIN_DB = 15; // above the echo
const BARGE_CHUNKS = 4; // 400 ms of it, so a cough, a bang or a short word does not stop Gemini
const ECHO_LEARN_CHUNKS = 4; // first 400 ms of each reply: only learn how loud the echo is

const loudness = (chunk: ArrayBuffer) => {
  const pcm = new Int16Array(chunk);
  let power = 0;
  for (const sample of pcm) power += (sample / 0x8000) ** 2;
  return 10 * Math.log10(power / Math.max(1, pcm.length) + 1e-10);
};

export const liveSupported = () =>
  typeof WebSocket !== "undefined" && typeof AudioWorkletNode !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);

export function startConversation(
  key: string,
  language: string,
  handlers: LiveHandlers,
  call?: { purchase_id: number; purpose: "rates" | "confirm" },
  idleMs = IDLE_MS,
  target?: LiveTarget,
): Conversation {
  let socket: WebSocket | undefined;
  let stream: MediaStream | undefined;
  let capture: AudioContext | undefined;
  let player: AudioContext | undefined;
  let queuedUntil = 0; // player time at which Gemini's speech ends
  const playing = new Set<AudioBufferSourceNode>();
  let over = false;
  let idleTimer = 0;
  let connectTimer = 0;
  let speakingTimer = 0;
  // Barge-in state
  let echo = -60;
  let echoChunks = 0;
  let learned: number[] = [];
  let loudRun = 0;
  let held: ArrayBuffer[] = []; // the start of what the owner said over Gemini
  let dropReply = false; // after an interruption: the rest of Gemini's old reply is not played
  let dropTimer = 0;

  const send = (message: object) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));
  let ready = false;
  const early: string[] = []; // said before Gemini was ready

  function finish(problem?: LiveProblem) {
    if (over) return;
    over = true;
    window.clearTimeout(idleTimer);
    window.clearTimeout(connectTimer);
    window.clearTimeout(speakingTimer);
    window.clearTimeout(dropTimer);
    stream?.getTracks().forEach((track) => track.stop()); // turns the mic light off
    silence();
    void capture?.close();
    void player?.close();
    socket?.close();
    handlers.onState("ended");
    if (problem) handlers.onProblem(problem);
  }

  function stayAlive() {
    window.clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => finish("idle"), idleMs);
  }

  function silence() {
    playing.forEach((node) => node.stop());
    playing.clear();
    queuedUntil = 0;
  }

  const geminiTalking = () => Boolean(player) && player!.currentTime < queuedUntil + ECHO_TAIL_MS / 1000;

  /** The owner spoke over Gemini: stop its voice now and let it hear them. */
  function bargeIn() {
    silence();
    dropReply = true;
    window.clearTimeout(dropTimer);
    dropTimer = window.setTimeout(() => (dropReply = false), 4000);
    window.clearTimeout(speakingTimer);
    handlers.onState("listening");
  }

  /** Each 100 ms of microphone: sent, held back while Gemini speaks, or an interruption. */
  function fromMic(chunk: ArrayBuffer) {
    if (socket?.readyState !== WebSocket.OPEN) return;
    if (!geminiTalking()) {
      echoChunks = loudRun = 0;
      learned = [];
      held = [];
      socket.send(chunk);
      return;
    }
    const db = loudness(chunk);
    held = [...held.slice(-3), chunk];
    if (echoChunks++ < ECHO_LEARN_CHUNKS) {
      // the middle value: the owner already talking as Gemini starts must not count as its echo
      learned = [...learned, db].sort((a, b) => a - b);
      echo = learned[Math.floor(learned.length / 2)];
      return;
    }
    if (db > Math.max(BARGE_MIN_DB, echo + BARGE_MARGIN_DB)) loudRun++;
    else {
      loudRun = 0;
      echo = db < echo ? echo * 0.8 + db * 0.2 : echo * 0.95 + db * 0.05;
    }
    if (loudRun >= BARGE_CHUNKS) {
      bargeIn();
      held.forEach((piece) => socket!.send(piece));
      held = [];
      loudRun = 0;
    }
  }

  function play(data: ArrayBuffer) {
    if (!player || dropReply) return;
    const samples = new Int16Array(data);
    if (!samples.length) return;
    const buffer = player.createBuffer(1, samples.length, 24_000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 0x8000;
    const node = player.createBufferSource();
    node.buffer = buffer;
    node.connect(player.destination);
    const at = Math.max(player.currentTime + 0.02, queuedUntil);
    node.start(at);
    queuedUntil = at + buffer.duration;
    playing.add(node);
    node.onended = () => playing.delete(node);
    handlers.onState("speaking");
    window.clearTimeout(speakingTimer);
    speakingTimer = window.setTimeout(
      () => !over && handlers.onState("listening"),
      (queuedUntil - player.currentTime) * 1000 + ECHO_TAIL_MS,
    );
    stayAlive();
  }

  async function receive(event: MessageEvent) {
    if (event.data instanceof ArrayBuffer) return play(event.data);
    const message = JSON.parse(event.data as string);
    switch (message.type) {
      case "ready":
        ready = true;
        for (const text of early.splice(0)) send({ type: "said", text });
        window.clearTimeout(connectTimer);
        handlers.onState("listening");
        stayAlive();
        break;
      case "transcript":
        handlers.onTranscript(message.who, message.text);
        stayAlive();
        break;
      case "final":
        handlers.onFinal?.(message.who, message.text);
        break;
      case "turn_complete":
        dropReply = false;
        handlers.onTurnEnd();
        break;
      case "interrupted":
        silence();
        dropReply = false;
        break;
      case "proposal": {
        const result = await handlers.onProposal(message.id, message.intent).catch(failed);
        send({ type: "result", id: message.id, ...result });
        break;
      }
      case "confirm": {
        const result = await handlers.onConfirm(message.id, message.mode === "upi" || message.mode === "cash" ? message.mode : undefined).catch(failed);
        send({ type: "result", id: message.call, ...result });
        break;
      }
      case "correct": {
        const result = handlers.onCorrect
          ? await handlers.onCorrect(message.card, message.fields ?? {}).catch(failed)
          : { status: "failed" as const, message: "The card cannot be changed by voice here." };
        send({ type: "result", id: message.id, ...result });
        break;
      }
      case "show":
        handlers.onShow?.(message.data as View);
        break;
      case "cancel":
        handlers.onCancel(message.id);
        break;
      case "lookup":
        handlers.onLookup?.(message.what, message.detail);
        break;
      case "rate":
        handlers.onRate?.(message.item_id, message.rate, message.note);
        break;
      case "call_ended":
        handlers.onCallEnded?.(message.agreed, message.summary);
        break;
      case "error":
        finish(message.code);
        break;
      default:
        handlers.onEvent?.(message);
    }
  }

  const failed = (error: Error): ToolResult => ({ status: "failed", message: error.message });

  async function open() {
    handlers.onState("connecting");
    connectTimer = window.setTimeout(() => finish("unavailable"), CONNECT_TIMEOUT_MS);
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      if (over) return stream.getTracks().forEach((track) => track.stop());
      capture = new AudioContext({ sampleRate: 16_000 });
      player = new AudioContext({ sampleRate: 24_000 });
      await capture.audioWorklet.addModule("/pcm-worklet.js");
      const worklet = new AudioWorkletNode(capture, "pcm-capture");
      worklet.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        // Gemini's own voice must never reach Gemini as the owner's words; talking over it does.
        fromMic(event.data);
      };
      capture.createMediaStreamSource(stream).connect(worklet);
      await Promise.all([capture.resume(), player.resume()]);
    } catch {
      return finish("mic");
    }
    if (over) return;
    socket = new WebSocket(target?.url ?? `${apiBaseUrl.replace(/^http/, "ws")}/live`);
    socket.binaryType = "arraybuffer";
    socket.onopen = () => send(target ? { type: "start", language, ...target.start } : { type: "start", key, language, token: token(), ...(call && { call }) });
    socket.onmessage = (event) => void receive(event);
    socket.onerror = () => finish("unavailable");
    socket.onclose = () => finish("ended");
  }

  void open();
  return {
    stop: () => {
      send({ type: "stop" });
      finish();
    },
    decided: (message) => void send({ type: "decided", message }),
    said: (text) => (ready ? void send({ type: "said", text }) : void early.push(text)),
    send: (message) => void send(message),
  };
}
