// The board: one big screen that shows whatever the owner asks to see, and a tray of pinned charts below it.
// The data analyst agent (backend) works out any question asked here or by voice: its own query over the books, the
// chart that fits and a short answer. This page only draws it, cross-fading from one view to the next.
import { LoaderCircle, Mic, MonitorPlay, Pin as PinIcon, SendHorizontal, Sparkles, StickyNote, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import ViewDisplay, { useViewText } from "../components/ViewDisplay";
import { ErrorNote } from "../components/ui";
import { api, MONTH_VIEWS, type Pin, type View, type ViewName } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";

// Charts pinned before the board became one screen open as the view that shows the same thing.
const CHART_VIEW: Record<string, ViewName> = {
  sales_trend: "sales_by_day", payment_split: "sales_by_month", top_products: "products", slow_products: "products",
  top_credit: "customers", credit_flow: "credit_by_month",
};
const FADE_MS = 450;

const same = (pin: Pin, view: View) => pin.kind === "view" && pin.ref === view.view
  && JSON.stringify(pin.body.params ?? {}) === JSON.stringify(view.params ?? {});

export default function BoardPage({ version, display, onDisplay, onTalk }: {
  version: number; display?: View; onDisplay: (view?: View) => void; onTalk?: () => void;
}) {
  const { t } = useI18n();
  const views = useViewText();
  const v = views.v;
  const [reload, setReload] = useState(0);
  const pins = useData(api.pins, [version, reload]);
  const [problem, setProblem] = useState<string>();
  const [, setAsking] = useState<string>();
  const [question, setQuestion] = useState("");
  const [thinking, setThinking] = useState(false);

  /** Any question about the figures, typed: the analyst answers it on the screen. */
  async function ask(event: FormEvent) {
    event.preventDefault();
    const words = question.trim();
    if (!words || thinking) return;
    setProblem(undefined);
    setThinking(true);
    try {
      // What is on the screen now goes too, so "make it a pie" or "only the top 5" changes it.
      const now = display?.view === "analysis" && display.params.sql
        ? { question: display.params.question ?? "", sql: display.params.sql, show: display.params.show ?? "" } : undefined;
      const found = await api.screen({ question: words, previous: now });
      if (found.view) {
        onDisplay(found.view);
        setQuestion("");
      } else setProblem(found.problem && found.problem !== "failed" ? `${t.analyst.cannot} ${found.problem}` : t.analyst.cannot);
    } catch (reason) {
      setProblem((reason as Error).message);
    } finally {
      setThinking(false);
    }
  }

  // One view on the screen; the one before it fades out on top while the new one comes in.
  const [leaving, setLeaving] = useState<{ view: View; key: number }>();
  const shownBefore = useRef<View | undefined>(undefined);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const before = shownBefore.current;
    shownBefore.current = display;
    setTurn((n) => n + 1);
    if (!before || before === display) return;
    setLeaving({ view: before, key: Date.now() });
    const timer = window.setTimeout(() => setLeaving(undefined), FADE_MS);
    return () => window.clearTimeout(timer);
  }, [display]);

  // The first visit shows the last 30 days, so the screen is never empty.
  useEffect(() => {
    if (!display) void api.view("sales_by_day").then((view) => onDisplay(view), () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function show(name: string, params = {}) {
    setProblem(undefined);
    setAsking(name);
    try {
      onDisplay(await api.view(name, params));
    } catch (reason) {
      setProblem((reason as Error).message);
    } finally {
      setAsking(undefined);
    }
  }

  async function act(action: () => Promise<unknown>) {
    setProblem(undefined);
    try {
      await action();
      setReload((n) => n + 1);
    } catch (reason) {
      setProblem((reason as Error).message);
    }
  }

  const all = pins.data ?? [];
  const pinned = Boolean(display && all.some((p) => same(p, display)));
  const pinTitle = (pin: Pin) => pin.kind === "view"
    ? (pin.ref === "custom" || pin.ref === "analysis" ? pin.body.subject ?? v.title.custom
      : `${v.title[pin.ref] ?? pin.ref}${pin.body.subject ? `: ${MONTH_VIEWS.includes(pin.ref) ? views.dateText(pin.body.subject) : pin.body.subject}` : ""}`)
    : pin.kind === "chart" ? t.board.charts[pin.ref] ?? pin.ref : pin.body.text ?? "";

  return (
    <div className="flex flex-col gap-3 lg:h-full lg:min-h-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="flex items-center gap-2 text-2xl font-extrabold leading-tight">
          <MonitorPlay className="size-6 text-brand-dark" aria-hidden /> {t.board.title}
        </h2>
        <form onSubmit={ask} role="search" aria-label={t.analyst.title} className="flex min-w-0 flex-1 items-center gap-2 lg:min-w-[28rem]">
          <label className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-2xl border-2 border-slate-300 bg-white px-3 focus-within:border-brand">
            <Sparkles className="size-5 shrink-0 text-brand-dark" aria-hidden />
            <span className="sr-only">{t.analyst.title}</span>
            <input data-testid="ask-analyst" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={400} placeholder={t.analyst.placeholder}
              className="min-w-0 flex-1 bg-transparent text-base text-slate-900 outline-none placeholder:text-slate-500" />
          </label>
          {onTalk && (
            <button type="button" onClick={onTalk} className="flex size-12 shrink-0 items-center justify-center rounded-2xl border-2 border-brand bg-white text-brand-dark">
              <Mic className="size-5" /><span className="sr-only">{t.analyst.speak}</span>
            </button>
          )}
          <button type="submit" disabled={!question.trim() || thinking} className="flex min-h-12 shrink-0 items-center gap-2 rounded-2xl bg-brand px-4 font-bold text-white disabled:opacity-50">
            {thinking ? <LoaderCircle className="size-5 animate-spin" /> : <SendHorizontal className="size-5" />} <span className="hidden sm:inline">{t.analyst.ask}</span>
          </button>
        </form>
      </div>
      {thinking && <p role="status" className="flex items-center gap-2 text-sm font-semibold text-slate-600"><LoaderCircle className="size-4 animate-spin" /> {t.analyst.thinking}</p>}
      <ErrorNote message={problem ?? pins.error} />

      <div className="relative min-h-[34rem] lg:min-h-0 lg:flex-1">
        {display ? (
          <div key={turn} className="h-full">
            <ViewDisplay view={display} pinned={pinned}
              onPin={() => void act(() => api.addPin({ kind: "view", ref: display.view, params: display.params }))} />
          </div>
        ) : (
          <div className="stage-in flex h-full items-center justify-center rounded-3xl border border-dashed border-slate-300 p-8 text-center text-slate-600">{v.idle}</div>
        )}
        {leaving && (
          <div key={leaving.key} aria-hidden className="screen-out pointer-events-none absolute inset-0">
            <ViewDisplay view={leaving.view} ghost />
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
        <span className="flex shrink-0 items-center gap-1 text-sm font-bold text-slate-700"><PinIcon className="size-4" aria-hidden /> {v.tray}</span>
        {pins.data && !all.length && <span className="text-sm text-slate-600">{v.trayEmpty}</span>}
        {all.length > 0 && <div role="list" aria-label={v.tray} className="flex items-center gap-2">
        {all.map((pin) => {
          const opens = pin.kind === "view" || pin.kind === "chart";
          const title = pinTitle(pin);
          const current = Boolean(display && same(pin, display));
          return (
            <div key={pin.id} role="listitem" data-testid="tray-pin" data-pin={pin.kind === "view" ? pin.ref : pin.kind}
              className={`pop-in flex min-h-10 max-w-64 shrink-0 items-center gap-1 rounded-xl border pl-3 text-sm font-semibold transition ${current ? "border-brand bg-brand-soft text-brand-dark" : "border-slate-300 bg-white text-slate-800"}`}>
              {opens ? (
                <button type="button" title={title} className="min-w-0 truncate py-2 text-left"
                  onClick={() => void show(pin.kind === "view" ? pin.ref : CHART_VIEW[pin.ref] ?? "sales_by_day", pin.kind === "view" ? pin.body.params ?? {} : {})}>
                  {title}
                </button>
              ) : (
                <span title={title} className="flex min-w-0 items-center gap-1 truncate py-2"><StickyNote className="size-4 shrink-0" aria-hidden /> <span className="truncate">{title}</span></span>
              )}
              <button type="button" onClick={() => void act(() => api.removePin(pin.id))}
                className="flex size-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:text-slate-900">
                <X className="size-4" /><span className="sr-only">{v.remove}: {title.slice(0, 60)}</span>
              </button>
            </div>
          );
        })}
        </div>}
      </div>
    </div>
  );
}
