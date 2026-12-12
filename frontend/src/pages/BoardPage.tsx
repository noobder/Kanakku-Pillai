// The board: one big screen that shows whatever the owner asks to see, and a tray of pinned charts below it.
// The screen agent (backend) decides what to show; this page only draws it, cross-fading from one view to the next.
import { MonitorPlay, Pin as PinIcon, StickyNote, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ViewDisplay, { useViewText } from "../components/ViewDisplay";
import { ErrorNote } from "../components/ui";
import { api, MONTH_VIEWS, type Pin, type View, type ViewName } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";

// Quick buttons, for when nobody is talking.
const QUICK: ViewName[] = ["sales_by_month", "sales_by_day", "income_expense", "customers", "credit_by_month", "workers"]; // Products has its own page
// Charts pinned before the board became one screen open as the view that shows the same thing.
const CHART_VIEW: Record<string, ViewName> = {
  sales_trend: "sales_by_day", payment_split: "sales_by_month", top_products: "products", slow_products: "products",
  top_credit: "customers", credit_flow: "credit_by_month",
};
const FADE_MS = 450;

const same = (pin: Pin, view: View) => pin.kind === "view" && pin.ref === view.view
  && JSON.stringify(pin.body.params ?? {}) === JSON.stringify(view.params ?? {});

export default function BoardPage({ version, display, onDisplay }: {
  version: number; display?: View; onDisplay: (view?: View) => void;
}) {
  const { t } = useI18n();
  const views = useViewText();
  const v = views.v;
  const [reload, setReload] = useState(0);
  const pins = useData(api.pins, [version, reload]);
  const [problem, setProblem] = useState<string>();
  const [asking, setAsking] = useState<string>();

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
    ? (pin.ref === "custom" ? pin.body.subject ?? v.title.custom
      : `${v.title[pin.ref] ?? pin.ref}${pin.body.subject ? `: ${MONTH_VIEWS.includes(pin.ref) ? views.dateText(pin.body.subject) : pin.body.subject}` : ""}`)
    : pin.kind === "chart" ? t.board.charts[pin.ref] ?? pin.ref : pin.body.text ?? "";

  return (
    <div className="flex flex-col gap-3 lg:h-full lg:min-h-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="flex items-center gap-2 text-2xl font-extrabold leading-tight">
          <MonitorPlay className="size-6 text-brand-dark" aria-hidden /> {t.board.title}
        </h2>
        <div role="group" aria-label={v.screen} className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin] lg:flex-wrap lg:justify-end lg:overflow-visible lg:pb-0">
          {QUICK.map((name) => (
            <button key={name} type="button" onClick={() => void show(name)} aria-pressed={display?.view === name}
              className={`min-h-9 shrink-0 whitespace-nowrap rounded-full border px-3 text-sm font-semibold transition active:scale-95 ${display?.view === name ? "border-brand bg-brand text-white" : "border-slate-300 bg-white text-slate-700 hover:border-brand"} ${asking === name ? "animate-pulse" : ""}`}>
              {v.title[name]}
            </button>
          ))}
        </div>
      </div>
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
