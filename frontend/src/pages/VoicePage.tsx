import { Check, Mic, SendHorizontal, Square, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import GeminiKey from "../components/GeminiKey";
import { Card, ErrorNote, Loading, ParserBadge, SectionTitle, WhatsAppLink } from "../components/ui";
import { api, type Activity, type ParserName, type Turn } from "../lib/api";
import { planFor, yesNo, type Outcome, type Plan } from "../lib/commands";
import { inr, num, when } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";
import { listen, listeningSupported, speak, stopSpeaking, type Listening } from "../lib/voice";
import { useData } from "../lib/useData";

type Pending = Extract<Plan, { kind: "confirm" }> & { parser: ParserName };
type Reply = Outcome & { parser?: ParserName };

interface Props {
  version: number;
  onChanged: () => void;
}

export default function VoicePage({ version, onChanged }: Props) {
  const { lang, t } = useI18n();
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState<Pending>();
  const [reply, setReply] = useState<Reply>();
  const [unknown, setUnknown] = useState<ParserName>();
  const [llmError, setLlmError] = useState<string>();
  const [aiReply, setAiReply] = useState<string>();
  const history = useRef<Turn[]>([]);
  const [error, setError] = useState<string>();
  const [mode, setMode] = useState<"cash" | "upi">("cash");

  const session = useRef<Listening | null>(null);
  // Speech callbacks outlive the render that created them, so they read refs.
  const pendingRef = useRef<Pending | undefined>(undefined);
  const busyRef = useRef(false);
  const modeRef = useRef(mode);
  const mounted = useRef(true);
  const result = useRef<HTMLDivElement>(null);
  modeRef.current = mode;

  const { data: today, error: todayError } = useData(api.today, [version]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      session.current?.abort();
      stopSpeaking();
    };
  }, []);

  // Keep a new card clear of the floating button and the bottom bar on short screens.
  useEffect(() => {
    if (pending || reply || unknown) result.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [pending, reply, unknown]);

  function updatePending(next: Pending | undefined) {
    pendingRef.current = next;
    setPending(next);
  }

  function updateBusy(next: boolean) {
    busyRef.current = next;
    setBusy(next);
  }

  function stopListening() {
    session.current?.abort();
    session.current = null;
    setListening(false);
  }

  function startListening() {
    setError(undefined);
    setTranscript("");
    session.current?.abort();
    session.current = listen(lang, {
      onTranscript: setTranscript,
      onError: setError,
      onDone: (text) => {
        session.current = null;
        setListening(false);
        if (text) void handle(text, true);
      },
    });
    setListening(Boolean(session.current));
  }

  async function confirm() {
    const plan = pendingRef.current;
    if (!plan || busyRef.current) return;
    updatePending(undefined);
    stopListening();
    updateBusy(true);
    try {
      const outcome = await plan.run(modeRef.current);
      history.current = []; // finished: the next command starts fresh
      onChanged();
      if (!mounted.current) return;
      setReply({ ...outcome, parser: plan.parser });
      // May be blocked after a spoken "haan"; the WhatsApp button is always shown too.
      if (outcome.orders?.length === 1) window.open(outcome.orders[0].whatsapp_url, "_blank", "noopener");
      void speak(outcome.speech, lang);
    } catch (reason) {
      setError((reason as Error).message);
      void speak((reason as Error).message, lang);
    } finally {
      updateBusy(false);
    }
  }

  function cancel() {
    if (!pendingRef.current) return;
    history.current = [];
    updatePending(undefined);
    stopListening();
    setReply({ text: t.cancelled, speech: t.cancelled });
    void speak(t.cancelled, lang);
  }

  async function handle(raw: string, fromVoice: boolean) {
    const text = raw.trim();
    if (!text || busyRef.current) return;
    setTranscript(text);
    setError(undefined);

    if (pendingRef.current) {
      const decision = yesNo(text);
      if (decision) return decision === "confirm" ? confirm() : cancel();
    }

    updateBusy(true);
    let plan: Plan;
    let parser: ParserName;
    try {
      const intent = await api.parse(text, history.current);
      parser = intent.parser;
      setLlmError(intent.llm_error ?? undefined);
      if (intent.type === "confirm" || intent.type === "cancel") {
        updateBusy(false);
        if (pendingRef.current) return intent.type === "confirm" ? confirm() : cancel();
        setReply({ text: t.nothingToConfirm, speech: "", parser });
        return;
      }
      plan = await planFor(intent, t);
    } catch (reason) {
      updateBusy(false);
      setError((reason as Error).message);
      return;
    }
    updateBusy(false);
    if (!mounted.current) return;

    // Background noise must not throw away a card that is waiting for "haan".
    if (plan.kind === "unknown" && pendingRef.current) {
      void speak(t.sayYesNoShort, lang);
      return;
    }

    updatePending(undefined);
    setReply(undefined);
    setUnknown(undefined);
    setAiReply(plan.kind === "unknown" ? plan.reply : undefined);
    const replied = plan.kind === "unknown" ? (plan.reply ?? "") : plan.text;
    history.current = [...history.current, { said: text, replied }].slice(-3);
    if (plan.kind === "unknown") {
      setUnknown(parser);
      void speak(plan.reply ?? t.notUnderstood, lang);
    } else if (plan.kind === "answer") {
      setReply({ ...plan, parser });
      void speak(plan.speech, lang);
    } else {
      const next = { ...plan, parser };
      setMode("cash");
      updatePending(next);
      await speak(plan.speech, lang);
      // After a spoken command, listen for "haan" / "nahi" once the card has been read.
      if (fromVoice && mounted.current && pendingRef.current === next && !session.current) startListening();
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    stopListening();
    void handle(typed, false);
    setTyped("");
  }

  function describe(entry: Activity): string {
    if (entry.kind === "udhaar") return t.activityUdhaar(entry.customer ?? "");
    if (entry.kind === "payment") return t.activityPaid(entry.customer ?? "", entry.mode === "upi" ? t.upi : t.cash);
    if (!entry.item || entry.qty === null) return t.counterSale;
    return t.activitySold(`${num(entry.qty)} ${t.units[entry.unit ?? ""] ?? entry.unit} ${entry.item}`);
  }

  function toggleMic() {
    if (listening) session.current?.stop();
    else startListening();
  }

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start lg:gap-6">
      <div>
      <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm lg:p-8">
      <div className="flex flex-col items-center py-4">
        <div className="relative">
          {listening && <span className="mic-ring absolute inset-0 rounded-full bg-brand" />}
          <button
            onClick={toggleMic}
            aria-label={listening ? t.micStop : t.micStart}
            className="relative flex size-36 items-center justify-center rounded-full bg-brand text-white shadow-lg shadow-teal-200 active:scale-95"
          >
            {listening ? <Square className="size-14" fill="currentColor" /> : <Mic className="size-16" />}
          </button>
        </div>
        <p className="mt-4 text-lg font-semibold">{listening ? t.listening : t.tapAndSpeak}</p>
        <p aria-live="polite" className="mt-1 min-h-7 text-center text-lg text-slate-600">
          {transcript && `“${transcript}”`}
        </p>
        {!listeningSupported() && <p className="mt-1 text-center text-sm text-brand-dark">{t.voice.unsupported}</p>}
      </div>

      <form onSubmit={submit} className="flex gap-2">
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={t.typeHere}
          aria-label={t.typeCommand}
          className="min-h-13 min-w-0 flex-1 rounded-xl border border-slate-300 px-4 text-lg outline-none focus:border-brand"
        />
        <button type="submit" aria-label={t.send} className="flex min-h-13 w-14 items-center justify-center rounded-xl bg-brand text-white">
          <SendHorizontal />
        </button>
      </form>

      <GeminiKey />
      </div>

      <ErrorNote message={error} />
      {llmError && !busy && (
        <p data-testid="llm-error" role="status" className="mt-3 rounded-xl bg-amber-100 p-3 font-medium text-amber-900">
          {t.geminiProblem(llmError)} {t.usedRules}
        </p>
      )}
      {busy && <Loading label={t.understanding} />}

      <div ref={result}>
        {pending && (
          <Card className="mt-4 !border-2 !border-brand bg-brand-soft">
            <ParserBadge parser={pending.parser} />
            <p className="my-3 text-2xl font-bold leading-snug">{pending.text}</p>
            {pending.askMode && (
              <div className="mb-3 grid grid-cols-2 gap-2">
                {(["cash", "upi"] as const).map((option) => (
                  <button
                    key={option}
                    onClick={() => setMode(option)}
                    aria-pressed={mode === option}
                    className={`min-h-11 rounded-xl border-2 font-bold ${mode === option ? "border-brand bg-white text-brand-dark" : "border-transparent bg-white/60 text-slate-600"}`}
                  >
                    {option === "cash" ? t.cash : t.upi}
                  </button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <button onClick={() => void confirm()} className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-green-700 text-lg font-bold text-white">
                <Check /> {t.confirm}
              </button>
              <button onClick={cancel} className="flex min-h-14 items-center justify-center gap-2 rounded-xl border-2 border-slate-300 bg-white text-lg font-bold">
                <X /> {t.cancel}
              </button>
            </div>
            <p className="mt-2 text-center text-sm text-slate-600">{t.sayYesNo}</p>
          </Card>
        )}

        {reply && (
          <Card className="mt-4">
            {reply.parser && <ParserBadge parser={reply.parser} />}
            <p className="mt-2 whitespace-pre-line text-xl font-semibold">{reply.text}</p>
            {reply.orders?.map((order) => (
              <div key={order.id} className="mt-3">
                <WhatsAppLink href={order.whatsapp_url}>WhatsApp: {order.distributor_name}</WhatsAppLink>
              </div>
            ))}
          </Card>
        )}

        {unknown && (
          <Card className="mt-4">
            <ParserBadge parser={unknown} />
            <p className="my-2 text-xl font-bold">{aiReply ?? t.notUnderstood}</p>
            <div className="flex flex-wrap gap-2">
              {t.examples.map((example) => (
                <button
                  key={example}
                  onClick={() => {
                    stopListening();
                    void handle(example, false);
                  }}
                  className="min-h-11 rounded-full border-2 border-brand px-4 py-2 text-left font-semibold text-brand-dark"
                >
                  {example}
                </button>
              ))}
            </div>
          </Card>
        )}
      </div>

      </div>

      <aside className="mt-5 lg:mt-0 lg:rounded-3xl lg:border lg:border-slate-200 lg:bg-white lg:p-6 lg:shadow-sm">
      <h2 className="mb-2 text-lg font-bold">{t.statsTitle}</h2>
      <ErrorNote message={todayError} />
      {!today && !todayError && <Loading />}
      {today && (
        <>
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: t.sales, value: today.total_sales, style: "bg-brand-soft text-brand-dark" },
              { label: t.udhaarGiven, value: today.udhaar_given, style: "bg-red-50 text-red-700" },
              { label: t.collected, value: today.payments_collected, style: "bg-green-50 text-green-700" },
            ].map((stat) => (
              <div key={stat.label} className={`rounded-2xl p-3 ${stat.style}`}>
                <p className="text-sm font-medium">{stat.label}</p>
                <p className="text-xl font-extrabold">{inr(stat.value)}</p>
              </div>
            ))}
          </div>

          <SectionTitle>{t.recent}</SectionTitle>
          {today.recent_activity.length === 0 && <p className="text-slate-600">{t.noEntries}</p>}
          <ul className="divide-y divide-slate-100">
            {today.recent_activity.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-semibold">{describe(entry)}</p>
                  <p className="text-sm text-slate-600">{when(entry.created_at, languageInfo(lang).locale)}</p>
                </div>
                <p className={`shrink-0 text-lg font-bold ${entry.kind === "udhaar" ? "text-red-600" : entry.kind === "payment" ? "text-green-700" : "text-slate-900"}`}>
                  {inr(entry.amount)}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
      </aside>
    </div>
  );
}
