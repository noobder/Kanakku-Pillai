// The page a customer opens by scanning the shop's QR code: sign in with a code, tell the ordering assistant what
// they need (voice or typing, or + on a product), check the order, place it, and follow it.

import { Check, ChevronLeft, LoaderCircle, LogOut, Mic, MicOff, Minus, PackageCheck, Plus, Search, SendHorizontal, ShoppingBag, Store, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { inr, num } from "../lib/format";
import { liveUrl, portal, portalLang, PortalError, portalToken, setPortalLang, setPortalToken, type Account, type CartLine, type CustomerOrder, type PayMode, type PortalItem, type ShopInfo } from "./portalApi";
import { PORTAL_STRINGS, type PortalLang, type PortalStrings } from "./strings";
import { canRecord, VoiceRecorder } from "./voice";
import { liveSupported, startConversation, type Conversation, type LiveState } from "../lib/live";

// ---------------------------------------------------------------- voice in (the browser's recogniser) and out
interface Recogniser {
  lang: string; interimResults: boolean; maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
  start(): void; stop(): void;
}
const RecogniserClass = (globalThis as unknown as { SpeechRecognition?: new () => Recogniser; webkitSpeechRecognition?: new () => Recogniser }).SpeechRecognition
  ?? (globalThis as unknown as { webkitSpeechRecognition?: new () => Recogniser }).webkitSpeechRecognition;

function speak(text: string, lang: string) {
  try {
    const synth = globalThis.speechSynthesis;
    if (!synth) return;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang;
    synth.speak(utterance);
  } catch {
    /* no voice out: the words are on the screen */
  }
}

const field = "min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-lg outline-none focus:border-brand";
const primary = "flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 text-lg font-bold text-white disabled:opacity-50";

export default function PortalApp() {
  const [lang, setLang] = useState<PortalLang>(portalLang());
  const t = PORTAL_STRINGS[lang];
  const [shop, setShop] = useState<ShopInfo>({ shop_name: "", ai: false, code_by: "", sms_by: "", upi_here: false, order_url: "" });
  const [me, setMe] = useState<{ name: string; phone: string } | null>(null);
  const [checking, setChecking] = useState(Boolean(portalToken()));

  useEffect(() => {
    document.documentElement.lang = lang;
    setPortalLang(lang);
  }, [lang]);
  useEffect(() => {
    portal.shop().then(setShop, () => undefined);
    if (!portalToken()) return;
    portal.me().then(setMe, () => setPortalToken("")).finally(() => setChecking(false));
  }, []);
  useEffect(() => {
    document.title = shop.shop_name ? t.title(shop.shop_name) : "Order";
  }, [shop.shop_name, t]);

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-4 pb-6 pt-4">
      <header className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="chip-icon"><Store className="size-5" aria-hidden /></span>
          <div className="min-w-0">
            <h1 className="line-clamp-2 text-lg font-extrabold leading-tight [overflow-wrap:anywhere]">{t.title(shop.shop_name || "…")}</h1>
            <p className="truncate text-sm text-slate-600">{me ? me.name : t.tagline}</p>
          </div>
        </div>
        <select value={lang} onChange={(e) => setLang(e.target.value as PortalLang)} aria-label="Language" className="min-h-11 shrink-0 rounded-xl border border-slate-300 bg-white px-2 font-semibold">
          {(Object.keys(PORTAL_STRINGS) as PortalLang[]).map((l) => <option key={l} value={l}>{PORTAL_STRINGS[l].langName}</option>)}
        </select>
      </header>
      {checking ? (
        <LoaderCircle className="mx-auto mt-10 size-8 animate-spin text-brand-dark" aria-label="…" />
      ) : me ? (
        <Shop t={t} me={me} shop={shop} onSignOut={() => { void portal.logout().catch(() => undefined); setPortalToken(""); setMe(null); }} />
      ) : (
        <SignIn t={t} onDone={setMe} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- signing in with a code
function SignIn({ t, onDone }: { t: PortalStrings; onDone: (me: { name: string; phone: string }) => void }) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [sent, setSent] = useState<{ demo_code?: string; known: boolean; name: string; to: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (reason) {
      setError(reason instanceof PortalError && reason.message !== "offline" ? reason.message : t.problem);
    } finally {
      setBusy(false);
    }
  };
  const send = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => setSent(await portal.sendCode(phone)));
  };
  const login = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const done = await portal.login(phone, code, name);
      setPortalToken(done.token);
      onDone(done);
    });
  };

  return (
    <section className="rise rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="mb-4 text-slate-700">{t.tagline}</p>
      {!sent ? (
        <form onSubmit={send} className="space-y-3">
          <label className="block">
            <span className="mb-1 block font-semibold">{t.name}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} className={field} />
          </label>
          <label className="block">
            <span className="mb-1 block font-semibold">{t.phone}</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" autoComplete="tel" maxLength={16} className={field} />
          </label>
          <p className="text-sm text-slate-600">{t.newHere}</p>
          <button type="submit" disabled={busy || !name.trim() || phone.replace(/\D/g, "").length < 10} className={primary}>{busy && <LoaderCircle className="size-5 animate-spin" />}{t.sendCode}</button>
        </form>
      ) : (
        <form onSubmit={login} className="space-y-3">
          {sent.known && <p className="font-semibold text-green-700">{t.welcomeBack(sent.name)}</p>}
          {sent.demo_code ? (
            <p role="status" data-testid="portal-demo-code" className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900">{t.demoCode(sent.demo_code)}</p>
          ) : (
            <p role="status" data-testid="portal-code-sent" className="rounded-xl bg-green-50 p-3 text-sm font-medium text-green-800">{t.codeSent(sent.to)}</p>
          )}
          <label className="block">
            <span className="mb-1 block font-semibold">{t.code}</span>
            <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={8} className={`${field} tracking-[0.3em]`} />
          </label>
          <button type="submit" disabled={busy || code.length < 4} className={primary}>{busy && <LoaderCircle className="size-5 animate-spin" />}{t.signIn}</button>
          <button type="button" onClick={() => { setSent(null); setCode(""); }} className="w-full min-h-11 font-semibold text-slate-600">{t.back}</button>
        </form>
      )}
      {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 font-medium text-red-700">{error}</p>}
    </section>
  );
}

// ---------------------------------------------------------------- ordering and following orders
// ---------------------------------------------------------------- talking with the assistant (Gemini Live)
type VoiceLine = { who: "you" | "ai"; text: string };
interface Voice {
  available: boolean; active: boolean; state: LiveState; lines: VoiceLine[]; partial: VoiceLine | null; card: string | null;
  problem: string; toggle: () => void; tap: (yes: boolean) => void; tell: (message: string) => void;
}

function useVoice(t: PortalStrings, ai: boolean, cart: CartLine[], on: { cart: (c: CartLine[]) => void; placed: () => void; upi: (order: number) => void }): Voice {
  const [state, setState] = useState<LiveState>("ended");
  const [lines, setLines] = useState<VoiceLine[]>([]);
  const [partial, setPartial] = useState<VoiceLine | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const conversation = useRef<Conversation | null>(null);
  const cartNow = useRef(cart);
  const handlers = useRef(on);
  handlers.current = on;
  const active = state !== "ended";

  useEffect(() => {
    // + and - on the screen: the assistant keeps the same cart
    if (cartNow.current !== cart && active) conversation.current?.send({ type: "cart", lines: cart.map((l) => ({ item_id: l.item_id, qty: l.qty })) });
    cartNow.current = cart;
  }, [cart, active]);
  useEffect(() => () => conversation.current?.stop(), []);

  const start = () => {
    setProblem("");
    setLines([]);
    setCard(null);
    globalThis.speechSynthesis?.cancel();
    conversation.current = startConversation("", t.speech, {
      onState: (next) => setState(next),
      onTranscript: (who, text) => setPartial((old) => (old && old.who === who ? { who, text: old.text + text } : { who, text })),
      onTurnEnd: () => undefined,
      onFinal: (who, text) => {
        setPartial(null);
        setLines((old) => [...old.slice(-5), { who, text }]);
      },
      onProposal: async () => ({ status: "failed", message: "" }),
      onConfirm: async () => ({ status: "failed", message: "" }),
      onCancel: () => undefined,
      onProblem: (code) => {
        if (code === "mic") setProblem(t.noMic);
        else if (code !== "idle" && code !== "ended") setProblem(t.voiceProblem);
      },
      onEvent: (message) => {
        if (message.type === "cart") handlers.current.cart(message.cart as CartLine[]);
        else if (message.type === "card") setCard(String(message.text));
        else if (message.type === "card_closed") setCard(null);
        else if (message.type === "done") {
          setCard(null);
          if (message.ok && message.kind === "place") handlers.current.placed();
        } else if (message.type === "upi") handlers.current.upi(Number(message.order));
      },
    }, undefined, 120_000, { url: liveUrl(), start: { token: portalToken(), cart: cartNow.current.map((l) => ({ item_id: l.item_id, qty: l.qty })) } });
  };

  return {
    available: ai && liveSupported(), active, state, lines, partial, card, problem,
    toggle: () => (active ? conversation.current?.stop() : start()),
    tap: (yes) => {
      setCard(null);
      conversation.current?.send({ type: "tap", yes });
    },
    tell: (message) => conversation.current?.decided(message),
  };
}

function VoiceBar({ t, voice }: { t: PortalStrings; voice: Voice }) {
  if (!voice.available) return null;
  if (!voice.active) {
    return (
      <div className="mb-4">
        <button type="button" onClick={voice.toggle} data-testid="portal-talk" className="flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#fbbf24] px-4 text-lg font-extrabold text-slate-900 shadow-md">
          <Mic className="size-6" />{t.talk}
        </button>
        <p className="mt-1 text-center text-sm text-slate-600">{t.talkHint}</p>
        {voice.problem && <p role="alert" className="mt-2 rounded-xl bg-red-50 p-3 text-sm font-medium text-red-700">{voice.problem}</p>}
      </div>
    );
  }
  const shown = voice.partial ? [...voice.lines, voice.partial] : voice.lines;
  return (
    <section aria-label={t.talk} data-testid="portal-voice" className="rise mb-4 rounded-3xl border-2 border-brand bg-white p-4 shadow-sm">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p role="status" className="flex items-center gap-2 font-bold text-brand-dark">
          <span className={`relative flex size-3 rounded-full ${voice.state === "speaking" ? "bg-green-600" : "bg-red-600"}`}>{voice.state === "listening" && <span className="mic-ring absolute inset-0 rounded-full bg-red-600" />}</span>
          {t.voiceStates[voice.state]}
        </p>
        <button type="button" onClick={voice.toggle} className="flex min-h-11 items-center gap-1 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-700"><MicOff className="size-4" />{t.endTalk}</button>
      </div>
      <div role="log" aria-live="polite" className="flex max-h-48 flex-col gap-2 overflow-y-auto">
        {shown.map((line, i) => (
          <p key={i} className={`max-w-[88%] rounded-2xl px-3 py-2 text-sm ${line.who === "you" ? "self-end bg-slate-100" : "self-start border border-slate-200 bg-white font-medium"}`}>{line.text}</p>
        ))}
      </div>
      {voice.card && (
        <div data-testid="portal-voice-card" className="mt-3 rounded-2xl bg-amber-50 p-3">
          <p className="font-bold text-amber-900">{voice.card}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => voice.tap(true)} className={primary}><Check className="size-5" />{t.yes}</button>
            <button type="button" onClick={() => voice.tap(false)} className="min-h-12 rounded-xl border-2 border-slate-300 font-bold text-slate-700">{t.no}</button>
          </div>
        </div>
      )}
    </section>
  );
}

function Shop({ t, me, shop, onSignOut }: { t: PortalStrings; me: { name: string; phone: string }; shop: ShopInfo; onSignOut: () => void }) {
  const [tab, setTab] = useState<"order" | "orders" | "account">("order");
  const [notice, setNotice] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [upiFor, setUpiFor] = useState<number | null>(null);
  const voice = useVoice(t, shop.ai, cart, {
    cart: setCart,
    placed: () => { setCart([]); setNotice(t.placed); setTab("orders"); },
    upi: (order) => { setUpiFor(order); setTab("orders"); },
  });
  return (
    <>
      <div className="mb-4 grid grid-cols-[1fr_auto] gap-1 rounded-xl bg-slate-100 p-1">
        <div role="tablist" className="grid grid-cols-3 gap-1">
          {(["order", "orders", "account"] as const).map((id) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`min-h-11 rounded-lg px-1 text-sm font-bold leading-tight ${tab === id ? "bg-white text-brand-dark shadow-sm" : "text-slate-600"}`}>
              {id === "order" ? t.orderTab : id === "orders" ? t.myOrders : t.account}
            </button>
          ))}
        </div>
        <button type="button" onClick={onSignOut} aria-label={t.signOut} title={t.signOut} className="flex min-h-11 w-11 items-center justify-center rounded-lg text-slate-600"><LogOut className="size-5" /></button>
      </div>
      <VoiceBar t={t} voice={voice} />
      {notice && <p role="status" className="rise mb-4 flex items-start gap-2 rounded-2xl bg-green-50 p-4 font-semibold text-green-700"><PackageCheck className="mt-0.5 size-5 shrink-0" />{notice}</p>}
      {tab === "order" ? <Ordering t={t} me={me} ai={shop.ai} cart={cart} setCart={setCart} voice={voice} onPlaced={() => { setNotice(t.placed); setTab("orders"); }} />
        : tab === "orders" ? <Orders t={t} shop={shop} upiFor={upiFor} onPaid={(id, mode) => { if (voice.active) voice.tell(`The customer chose ${mode} for order #${id} on the screen.`); }} /> : <AccountView t={t} />}
    </>
  );
}

function Ordering({ t, me, ai, cart, setCart, voice, onPlaced }: {
  t: PortalStrings; me: { name: string }; ai: boolean; cart: CartLine[]; setCart: (update: CartLine[] | ((old: CartLine[]) => CartLine[])) => void; voice: Voice; onPlaced: () => void;
}) {
  const [items, setItems] = useState<PortalItem[]>([]);
  const [said, setSaid] = useState<{ who: "you" | "ai"; text: string }[]>([{ who: "ai", text: t.hello(me.name) }]);
  const history = useRef<{ said: string; replied: string }[]>([]);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [query, setQuery] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const recogniser = useRef<Recogniser | null>(null);
  const recorder = useRef<VoiceRecorder | null>(null);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    portal.items().then(setItems, () => undefined);
  }, []);
  useEffect(() => {
    setSaid((old) => (old.length === 1 ? [{ who: "ai", text: t.hello(me.name) }] : old));
  }, [t, me.name]);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [said]);

  const total = useMemo(() => Math.round(cart.reduce((sum, l) => sum + l.amount, 0) * 100) / 100, [cart]);
  const inCart = (id: number) => cart.find((l) => l.item_id === id)?.qty ?? 0;

  const ask = useCallback(async (text: string) => {
    const words = text.trim();
    if (!words || busy) return;
    setSaid((old) => [...old, { who: "you", text: words }]);
    setBusy(true);
    try {
      const answer = await portal.assistant(words, cart, history.current.slice(-4));
      setCart(answer.cart);
      history.current.push({ said: words, replied: answer.reply });
      setSaid((old) => [...old, { who: "ai", text: answer.reply }]);
      speak(answer.reply, t.speech);
      if (answer.checkout) setReviewing(true);
    } catch {
      setSaid((old) => [...old, { who: "ai", text: t.problem }]);
    } finally {
      setBusy(false);
    }
  }, [busy, cart, t]);

  // With the shop's AI on, the voice itself goes to Gemini (better with product names and mixed languages).
  const listenWithGemini = async () => {
    const r = new VoiceRecorder();
    recorder.current = r;
    globalThis.speechSynthesis?.cancel();
    setListening(true);
    let audio = "";
    try {
      audio = await r.record();
    } catch {
      setListening(false);
      return setSaid((old) => [...old, { who: "ai", text: t.noMic }]);
    }
    setListening(false);
    recorder.current = null;
    if (!audio) return;
    setBusy(true);
    try {
      const answer = await portal.voice(audio, cart, history.current.slice(-4));
      const heard = answer.heard?.trim() || "🎤";
      setCart(answer.cart);
      history.current.push({ said: heard, replied: answer.reply });
      setSaid((old) => [...old, { who: "you", text: heard }, { who: "ai", text: answer.reply }]);
      speak(answer.reply, t.speech);
      if (answer.checkout) setReviewing(true);
    } catch (reason) {
      setSaid((old) => [...old, { who: "ai", text: reason instanceof PortalError && reason.message !== "offline" ? reason.message : t.problem }]);
    } finally {
      setBusy(false);
    }
  };

  const listen = () => {
    if (voice.available) return voice.toggle(); // a spoken conversation with Gemini Live
    if (listening) return recorder.current ? recorder.current.stop() : recogniser.current?.stop();
    if (busy) return;
    if (ai && canRecord()) return void listenWithGemini();
    if (!RecogniserClass) return setSaid((old) => [...old, { who: "ai", text: t.noMic }]);
    const r = new RecogniserClass();
    r.lang = t.speech;
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      const heard = e.results[0]?.[0]?.transcript ?? "";
      if (heard) void ask(heard);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    recogniser.current = r;
    globalThis.speechSynthesis?.cancel();
    setListening(true);
    r.start();
  };

  const change = (item: PortalItem, by: number) => {
    setCart((old) => {
      const qty = Math.max(0, Math.min(item.stock, inCart(item.id) + by));
      const rest = old.filter((l) => l.item_id !== item.id);
      if (!qty) return rest;
      const line = { item_id: item.id, name: item.name, qty, unit: item.unit, rate: item.price, amount: Math.round(qty * item.price * 100) / 100 };
      const at = old.findIndex((l) => l.item_id === item.id);
      return at < 0 ? [...old, line] : old.map((l) => (l.item_id === item.id ? line : l));
    });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const words = typed;
    setTyped("");
    void ask(words);
  };

  const shown = items.filter((i) => !query.trim() || i.name.toLowerCase().includes(query.trim().toLowerCase()));
  const unitOf = (unit: string) => items.find((i) => i.unit === unit)?.unit_name ?? unit;

  if (reviewing) return <Review t={t} cart={cart} total={total} unitOf={unitOf} onBack={() => setReviewing(false)} onPlaced={() => { setCart([]); setReviewing(false); onPlaced(); }} />;

  return (
    <div className="space-y-4">
      <section aria-label="Assistant" className="hero rounded-3xl border border-slate-200 p-4 shadow-sm">
        <div ref={log} role="log" aria-live="polite" className="mb-3 flex max-h-64 flex-col gap-2 overflow-y-auto">
          {said.map((line, i) => (
            <p key={i} className={`max-w-[88%] rounded-2xl px-4 py-2.5 ${line.who === "you" ? "self-end bg-slate-100" : "self-start border border-slate-200 bg-white font-medium"}`}>{line.text}</p>
          ))}
          {busy && <p className="flex items-center gap-2 self-start text-slate-600"><LoaderCircle className="size-4 animate-spin" />{t.thinking}</p>}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={listen} aria-pressed={listening || voice.active} aria-label={listening ? t.listening : t.speak} className={`relative flex size-14 shrink-0 items-center justify-center rounded-full shadow-md ${listening ? "bg-red-600 text-white" : "bg-[#fbbf24] text-slate-900"}`}>
            {listening && <span className="mic-ring absolute inset-0 rounded-full bg-red-600" />}
            {listening ? <MicOff className="relative size-6" /> : <Mic className="relative size-6" />}
          </button>
          <form onSubmit={submit} className="flex min-w-0 flex-1 gap-2">
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={listening ? t.listening : t.typeHere} aria-label={t.typeHere} maxLength={300} className={`${field} min-w-0 flex-1`} />
            <button type="submit" aria-label={t.send} disabled={!typed.trim() || busy} className="flex min-h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand text-white disabled:opacity-50"><SendHorizontal /></button>
          </form>
        </div>
      </section>

      <section aria-label={t.cart} data-testid="portal-cart" className="rounded-3xl border-2 border-brand bg-white p-4 shadow-sm">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-bold"><ShoppingBag className="size-5" />{t.cart}</h2>
        {cart.length === 0 ? <p className="text-slate-600">{t.empty}</p> : (
          <>
            <ul className="divide-y divide-slate-100">
              {cart.map((line) => (
                <li key={line.item_id} className="flex items-center justify-between gap-2 py-2">
                  <span className="min-w-0"><span className="font-semibold">{line.name}</span> <span className="text-sm text-slate-600">{num(line.qty)} {unitOf(line.unit)} × {inr(line.rate)}</span></span>
                  <span className="shrink-0 font-bold">{inr(line.amount)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-xl font-extrabold"><span>{t.total}</span><span>{inr(total)}</span></p>
            <button type="button" onClick={() => setReviewing(true)} className={`${primary} mt-3`}><Check className="size-5" />{t.review}</button>
          </>
        )}
      </section>

      <section aria-label={t.products} className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="mb-2 text-lg font-bold">{t.products}</h2>
        <label className="mb-2 flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 focus-within:border-brand">
          <Search className="size-4 shrink-0 text-slate-500" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.search} aria-label={t.search} className="min-w-0 flex-1 bg-transparent outline-none" />
        </label>
        <ul className="divide-y divide-slate-100">
          {shown.map((item) => {
            const qty = inCart(item.id);
            return (
              <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{item.name}</p>
                  <p className="text-sm text-slate-600">
                    {t.each(inr(item.price), item.unit_name)}
                    {!item.available ? <span className="ml-2 font-semibold text-red-700">{t.out}</span> : item.stock <= 5 ? <span className="ml-2 font-semibold text-amber-800">{t.left(num(item.stock))}</span> : null}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {qty > 0 && (
                    <>
                      <button type="button" onClick={() => change(item, -1)} aria-label={t.less(item.name)} className="flex size-10 items-center justify-center rounded-full border border-slate-300"><Minus className="size-4" /></button>
                      <span className="w-8 text-center font-bold tabular-nums">{num(qty)}</span>
                    </>
                  )}
                  <button type="button" onClick={() => change(item, 1)} disabled={!item.available || qty >= item.stock} aria-label={t.add(item.name)} className="flex size-10 items-center justify-center rounded-full bg-brand text-white disabled:opacity-40"><Plus className="size-4" /></button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function Review({ t, cart, total, unitOf, onBack, onPlaced }: { t: PortalStrings; cart: CartLine[]; total: number; unitOf: (u: string) => string; onBack: () => void; onPlaced: () => void }) {
  const [pickup, setPickup] = useState(true);
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const place = async () => {
    setBusy(true);
    setError("");
    try {
      await portal.place(cart, pickup, address, note);
      onPlaced();
    } catch (reason) {
      setError(reason instanceof PortalError && reason.message !== "offline" ? reason.message : t.problem);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="rise space-y-4 rounded-3xl border-2 border-brand bg-white p-5 shadow-sm">
      <button type="button" onClick={onBack} className="flex min-h-11 items-center gap-1 font-semibold text-slate-600"><ChevronLeft className="size-5" />{t.back}</button>
      <h2 className="text-2xl font-extrabold">{t.reviewTitle}</h2>
      <ul className="divide-y divide-slate-100">
        {cart.map((line) => (
          <li key={line.item_id} className="flex justify-between gap-2 py-2"><span>{line.name} <span className="text-slate-600">{num(line.qty)} {unitOf(line.unit)} × {inr(line.rate)}</span></span><span className="font-bold">{inr(line.amount)}</span></li>
        ))}
      </ul>
      <p className="flex justify-between text-2xl font-extrabold"><span>{t.total}</span><span>{inr(total)}</span></p>
      <div className="grid grid-cols-2 gap-2">
        {[true, false].map((option) => (
          <button key={String(option)} type="button" aria-pressed={pickup === option} onClick={() => setPickup(option)} className={`min-h-12 rounded-xl border-2 px-2 font-bold ${pickup === option ? "border-brand text-brand-dark" : "border-slate-300 text-slate-600"}`}>
            {option ? t.pickup : t.delivery}
          </button>
        ))}
      </div>
      {!pickup && <label className="block"><span className="mb-1 block font-semibold">{t.address}</span><textarea value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} rows={2} className={`${field} py-2`} /></label>}
      <label className="block"><span className="mb-1 block font-semibold">{t.note}</span><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className={field} /></label>
      <p className="text-sm text-slate-600">{t.payAtShop}</p>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 font-medium text-red-700">{error}</p>}
      <button type="button" onClick={() => void place()} disabled={busy || !cart.length || (!pickup && !address.trim())} className={primary}>{busy ? <LoaderCircle className="size-5 animate-spin" /> : <Check className="size-5" />}{t.place} · {inr(total)}</button>
    </section>
  );
}

const STEPS = ["new", "accepted", "ready", "completed"] as const;

function Orders({ t, shop, upiFor, onPaid }: { t: PortalStrings; shop: ShopInfo; upiFor: number | null; onPaid: (id: number, mode: PayMode) => void }) {
  const [orders, setOrders] = useState<CustomerOrder[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => portal.orders().then((o) => { setOrders(o); setError(""); }, () => setError(t.problem)), [t]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 4000); // the customer follows the order as the shop moves it on
    return () => clearInterval(timer);
  }, [load]);
  if (!orders) return error ? <p role="alert" className="text-red-700">{error}</p> : <LoaderCircle className="mx-auto size-8 animate-spin text-brand-dark" />;
  if (!orders.length) return <p className="text-slate-600">{t.noOrders}</p>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">{t.updated}</p>
      {orders.map((order) => {
        const at = STEPS.indexOf(order.status as (typeof STEPS)[number]);
        return (
          <article key={order.id} data-testid="portal-order" className="rise rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-lg font-extrabold">{t.orderNo(order.id)}</h3>
              <span className="font-bold">{inr(order.total)}</span>
            </div>
            <p className="mb-3 text-sm text-slate-600">{order.lines.map((l) => `${l.name} ${num(l.qty)}`).join(", ")}</p>
            {order.status === "cancelled" ? (
              <p className="flex items-center gap-2 font-semibold text-red-700"><X className="size-5" />{t.cancelled}{order.reason === "by_customer" ? ` (${t.byYou})` : order.reason && order.reason !== "by_shop" ? `: ${order.reason}` : ""}</p>
            ) : (
              <ol className="grid grid-cols-4 gap-1" aria-label={t.steps[order.status as keyof PortalStrings["steps"]]}>
                {STEPS.map((step, i) => (
                  <li key={step} className="text-center">
                    <span className={`mx-auto mb-1 flex size-8 items-center justify-center rounded-full text-sm font-bold ${i <= at ? "bg-brand text-white" : "bg-slate-100 text-slate-500"}`}>{i < at || order.status === "completed" ? <Check className="size-4" /> : i + 1}</span>
                    <span className={`block text-xs leading-tight ${i === at ? "font-bold" : "text-slate-600"}`}>{t.steps[step]}</span>
                  </li>
                ))}
              </ol>
            )}
            {(order.status === "accepted" || order.status === "ready") && !order.paid && <PayChoice t={t} order={order} shop={shop} openUpi={upiFor === order.id} onDone={(mode) => { onPaid(order.id, mode); void load(); }} />}
            {order.paid && order.status !== "completed" && order.pay_mode && (
              <p data-testid="portal-paid" className="mt-3 flex items-center gap-2 rounded-xl bg-green-50 p-3 font-semibold text-green-700"><Check className="size-5" />{t.paid[order.pay_mode]}</p>
            )}
            {order.status === "ready" && <p className="mt-3 rounded-xl bg-green-50 p-3 font-semibold text-green-700">{order.pickup ? t.readyPickup : t.readyDelivery}</p>}
            {order.status === "completed" && order.pay_mode && <p className="mt-3 text-sm font-semibold text-green-700">{t.paid[order.pay_mode]}</p>}
            {order.status === "new" && (
              <button type="button" onClick={() => void portal.cancel(order.id).then(load, () => setError(t.problem))} className="mt-3 min-h-11 w-full rounded-xl border-2 border-slate-300 font-bold">{t.cancel}</button>
            )}
          </article>
        );
      })}
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- choosing how to pay, after the shop accepts
function PayChoice({ t, order, shop, openUpi, onDone }: { t: PortalStrings; order: CustomerOrder; shop: ShopInfo; openUpi: boolean; onDone: (mode: PayMode) => void }) {
  const [step, setStep] = useState<"choose" | "upi" | "credit">(openUpi && shop.upi_here ? "upi" : "choose");
  useEffect(() => {
    if (openUpi && shop.upi_here) setStep("upi"); // the assistant was asked to pay by UPI: the PIN goes in here
  }, [openUpi, shop.upi_here]);
  const [changing, setChanging] = useState(false);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const total = inr(order.total);
  const choose = async (mode: PayMode) => {
    setBusy(true);
    setError("");
    try {
      await portal.pay(order.id, mode);
      setStep("choose");
      setChanging(false);
      onDone(mode);
    } catch (reason) {
      setError(reason instanceof PortalError && reason.message !== "offline" ? reason.message : t.problem);
    } finally {
      setBusy(false);
    }
  };
  const option = "flex min-h-16 flex-col items-center justify-center rounded-2xl border-2 border-slate-300 bg-white px-2 py-2 text-center disabled:opacity-50";

  if (order.pay_choice === "cash" && !changing) {
    return (
      <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-amber-50 p-3" data-testid="portal-chose-cash">
        <p className="font-semibold text-amber-900">{t.choseCash(total)}</p>
        <button type="button" onClick={() => setChanging(true)} className="min-h-11 shrink-0 rounded-xl border-2 border-amber-300 px-3 font-bold text-amber-900">{t.change}</button>
      </div>
    );
  }
  return (
    <div className="mt-3 rounded-2xl border-2 border-brand p-3" data-testid="portal-pay">
      {step === "choose" && (
        <>
          <p className="mb-2 font-bold">{t.howPay}</p>
          <div className={`grid gap-2 ${shop.upi_here ? "grid-cols-3" : "grid-cols-2"}`}>
            <button type="button" disabled={busy} onClick={() => void choose("cash")} className={option} data-testid="pay-cash">
              <span className="font-extrabold">{t.payCash}</span><span className="text-xs text-slate-600">{t.payCashHint}</span>
            </button>
            {shop.upi_here && (
              <button type="button" disabled={busy} onClick={() => setStep("upi")} className={option} data-testid="pay-upi">
                <span className="font-extrabold">{t.payUpi}</span><span className="text-xs text-slate-600">{t.payUpiHint}</span>
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => setStep("credit")} className={option} data-testid="pay-credit">
              <span className="font-extrabold">{t.payCredit}</span><span className="text-xs text-slate-600">{t.payCreditHint}</span>
            </button>
          </div>
        </>
      )}
      {step === "upi" && (
        <form onSubmit={(e) => { e.preventDefault(); void choose("upi"); }} className="space-y-3" data-testid="portal-upi">
          <p className="font-bold">{t.upiTitle(shop.shop_name || "…")}</p>
          <p className="text-3xl font-extrabold">{total}</p>
          <label className="block">
            <span className="mb-1 block font-semibold">{t.upiPin}</span>
            <input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} type="password" inputMode="numeric" autoComplete="off" className={`${field} tracking-[0.4em]`} />
          </label>
          <p className="text-xs text-slate-600">{t.upiDemo}</p>
          <button type="submit" disabled={busy || pin.length < 4} className={primary}>{busy && <LoaderCircle className="size-5 animate-spin" />}{t.upiPay(total)}</button>
          <button type="button" onClick={() => setStep("choose")} className="w-full min-h-11 font-semibold text-slate-600">{t.back}</button>
        </form>
      )}
      {step === "credit" && (
        <div className="space-y-3">
          <p className="font-bold">{t.confirmCredit(total)}</p>
          <button type="button" disabled={busy} onClick={() => void choose("credit")} className={primary} data-testid="pay-credit-yes">{busy && <LoaderCircle className="size-5 animate-spin" />}{t.yesAdd}</button>
          <button type="button" onClick={() => setStep("choose")} className="w-full min-h-11 font-semibold text-slate-600">{t.back}</button>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm font-medium text-red-700">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- the customer's account, as the shop's books have it
function AccountView({ t }: { t: PortalStrings }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => portal.account().then((a) => { setAccount(a); setError(""); }, () => setError(t.problem)), [t]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5000); // what the shop records shows up here
    return () => clearInterval(timer);
  }, [load]);
  if (!account) return error ? <p role="alert" className="text-red-700">{error}</p> : <LoaderCircle className="mx-auto size-8 animate-spin text-brand-dark" />;
  const owes = account.balance > 0.005, ahead = account.balance < -0.005;
  return (
    <div className="space-y-4" data-testid="portal-account">
      <section className={`rounded-3xl p-5 shadow-sm ${owes ? "bg-red-50 text-red-800" : "bg-green-50 text-green-800"}`}>
        <p className="font-semibold">{owes ? t.owe : ahead ? t.advance : t.settled}</p>
        <p className="text-4xl font-extrabold" data-testid="portal-balance">{inr(Math.abs(account.balance))}</p>
        <p className="mt-1 text-sm opacity-80">{account.name} · +{account.phone}</p>
      </section>
      <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="mb-2 text-lg font-extrabold">{t.entries}</h2>
        {account.entries.length === 0 ? <p className="text-slate-600">{t.noEntries}</p> : (
          <ul className="divide-y divide-slate-100">
            {account.entries.map((e) => (
              <li key={e.id} className="py-2">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold">{e.type === "udhaar" ? t.entryCredit : t.entryPayment(e.mode ?? "")}<span className="ml-2 text-xs font-normal text-slate-500">{e.created_at.replace("T", " ")}</span></span>
                  <span className={`font-bold ${e.type === "udhaar" ? "text-red-700" : "text-green-700"}`}>{e.type === "udhaar" ? "+" : "−"}{inr(e.amount)}</span>
                </div>
                {e.lines.length > 0 ? (
                  <p className="text-sm text-slate-600">{e.lines.map((l) => `${l.name} ${num(l.qty)}`).join(", ")}</p>
                ) : e.note ? <p className="text-sm text-slate-600">{e.note}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
