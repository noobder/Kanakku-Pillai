// One speech-to-speech conversation: microphone -> our backend -> Gemini, and Gemini's voice back.

import { apiBaseUrl, type Intent } from "./api";
import { token } from "./session";

export type LiveState = "connecting" | "listening" | "speaking" | "ended";
export type LiveProblem = "bad_key" | "quota" | "model" | "unavailable" | "ended" | "mic" | "idle";

export interface ToolResult {
  status: "needs_confirmation" | "saved" | "not_possible" | "failed";
  message: string;
}

export interface LiveHandlers {
  onState: (state: LiveState) => void;
  onTranscript: (who: "you" | "ai", text: string) => void;
  onTurnEnd: () => void;
  /** Gemini wants to change something: show the confirm card. */
  onProposal: (id: string, intent: Intent) => Promise<ToolResult>;
  /** The owner said yes (checked by the backend): save it. */
  onConfirm: (id: string) => Promise<ToolResult>;
  onCancel: (id: string) => void;
  /** Gemini is reading the books or the news to answer. */
  onLookup?: (what: string, detail: string) => void;
  onProblem: (problem: LiveProblem) => void;
  /** Practice call only: the salesperson stated a rate, or the call finished. */
  onRate?: (itemId: number, rate: number, note: string) => void;
  onCallEnded?: (agreed: boolean, summary: string) => void;
}

export interface Conversation {
  stop: () => void;
  /** Tell Gemini the owner used a button instead of speaking. */
  decided: (message: string) => void;
}

const CONNECT_TIMEOUT_MS = 15_000;
const IDLE_MS = 90_000; // close a forgotten conversation instead of streaming for ever
const ECHO_TAIL_MS = 600; // keep ignoring the mic briefly after Gemini stops

export const liveSupported = () =>
  typeof WebSocket !== "undefined" && typeof AudioWorkletNode !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);

export function startConversation(
  key: string,
  language: string,
  handlers: LiveHandlers,
  call?: { purchase_id: number; purpose: "rates" | "confirm" },
  idleMs = IDLE_MS,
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

  const send = (message: object) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));

  function finish(problem?: LiveProblem) {
    if (over) return;
    over = true;
    window.clearTimeout(idleTimer);
    window.clearTimeout(connectTimer);
    window.clearTimeout(speakingTimer);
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

  function play(data: ArrayBuffer) {
    if (!player) return;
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
        window.clearTimeout(connectTimer);
        handlers.onState("listening");
        stayAlive();
        break;
      case "transcript":
        handlers.onTranscript(message.who, message.text);
        stayAlive();
        break;
      case "turn_complete":
        handlers.onTurnEnd();
        break;
      case "interrupted":
        silence();
        break;
      case "proposal": {
        const result = await handlers.onProposal(message.id, message.intent).catch(failed);
        send({ type: "result", id: message.id, ...result });
        break;
      }
      case "confirm": {
        const result = await handlers.onConfirm(message.id).catch(failed);
        send({ type: "result", id: message.call, ...result });
        break;
      }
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
        // Gemini's own voice must never reach the mic stream, or it could "say yes" to itself.
        if (socket?.readyState === WebSocket.OPEN && !geminiTalking()) socket.send(event.data);
      };
      capture.createMediaStreamSource(stream).connect(worklet);
      await Promise.all([capture.resume(), player.resume()]);
    } catch {
      return finish("mic");
    }
    if (over) return;
    socket = new WebSocket(`${apiBaseUrl.replace(/^http/, "ws")}/live`);
    socket.binaryType = "arraybuffer";
    socket.onopen = () => send({ type: "start", key, language, token: token(), ...(call && { call }) });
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
  };
}
