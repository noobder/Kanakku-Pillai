// Draws anything the owner asked to see (a View from the backend): the key figures, a chart and the full table.
// Every number comes from the books; values are printed as labels or in the table, so colour is never the only key.
import { Pin as PinIcon, X } from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, LabelList, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
  type TooltipContentProps,
} from "recharts";
import { MONTH_VIEWS, type View, type ViewRow } from "../lib/api";
import { inr, inrShort } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";

const AXIS = { fontSize: 12, fill: "var(--color-slate-600)" };
const SERIES = ["var(--color-series-1)", "var(--color-series-2)", "var(--color-series-3)"];
const MONEY_SERIES = new Set(["cash", "upi", "credit", "paid", "balance", "amount", "total", "discount"]);

export function useViewText() {
  const { lang, t } = useI18n();
  const v = t.views;
  const locale = languageInfo(lang).locale;
  const label = (key: string) => v.label[key] ?? key.replace(/_/g, " ");
  const dateText = (iso: string) => {
    if (/^\d{4}-\d{2}$/.test(iso)) return new Date(`${iso}-01T00:00:00`).toLocaleDateString(locale, { month: "short", year: "2-digit" });
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return new Date(`${iso}T00:00:00`).toLocaleDateString(locale, { day: "numeric", month: "short" });
    return iso;
  };
  const cell = (key: string, value: ViewRow[string], money = false) => {
    if (value === null || value === undefined || value === "") return "—";
    if (typeof value === "boolean") return value ? v.yes : v.no;
    if (money && typeof value === "number") return inr(value);
    if (typeof value === "number") return value.toLocaleString(locale);
    if (key === "month" || key === "date" || /^\d{4}-\d{2}(-\d{2})?$/.test(value)) return dateText(value);
    if (key === "entry" || key === "mode" || key === "role") return v.label[value] ?? value;
    return value;
  };
  const title = (view: View) => view.view === "custom" ? (view.subject ?? v.title.custom)
    : `${v.title[view.view] ?? view.view}${view.subject && !MONTH_VIEWS.includes(view.view) ? `: ${view.subject}` : ""}`;
  // The month in full ("December 2026"): "Dec 26" reads like a day.
  const monthText = (iso: string) => /^\d{4}-\d{2}$/.test(iso) ? new Date(`${iso}-01T00:00:00`).toLocaleDateString(locale, { month: "long", year: "numeric" }) : dateText(iso);
  const period = (view: View) => (MONTH_VIEWS.includes(view.view) && view.subject ? monthText(view.subject)
    : view.period ? `${dateText(view.period.from)} – ${dateText(view.period.to)}` : "");
  return { v, label, cell, title, period, dateText };
}

function Tip({ active, payload, label, money }: TooltipContentProps & { money?: boolean }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-900 shadow-md">
      {label !== undefined && <p className="font-bold">{String(label)}</p>}
      {payload.map((row) => (
        <p key={String(row.dataKey)} className="flex items-center gap-1.5 text-slate-700">
          <span className="inline-block size-2.5 rounded-sm" style={{ background: row.color }} />
          {row.name}: <span className="font-semibold text-slate-900">{(money ?? MONEY_SERIES.has(String(row.dataKey))) ? inr(Number(row.value)) : Number(row.value).toLocaleString()}</span>
        </p>
      ))}
    </div>
  );
}

export function ViewChart({ view, compact = false }: { view: View; compact?: boolean }) {
  const { label, cell, dateText } = useViewText();
  const chart = view.chart;
  if (!chart) return null;
  const source = (chart.data ?? view.rows).slice(0, chart.rows ?? (compact ? 12 : 400));
  // Only the drawn fields: Recharts copies every field onto the SVG, so a "role" column would become an ARIA role.
  const data: (ViewRow & { _x: string; _total: number })[] = source.map((row) => ({
    ...Object.fromEntries(chart.series.map((s) => [s, row[s]])),
    _total: chart.series.reduce((sum, s) => sum + (Number(row[s]) || 0), 0), // the whole bar, for stacked labels
    _x: chart.x === "name" ? String(row[chart.x]) : dateText(String(row[chart.x])),
  }));
  if (!data.length) return null;
  const money = chart.money ?? chart.series.some((s) => MONEY_SERIES.has(s));
  const seriesName = (s: string) => label(s === "value" && chart.name ? chart.name : s);
  const tip = (props: TooltipContentProps) => <Tip {...props} money={money} />;
  const sideways = chart.x === "name"; // names read best down the side
  const labelled = data.length <= (compact ? 8 : 14);
  const valueText = (value: unknown) => (money ? inr(Number(value)) : cell("", Number(value)));
  const last = chart.series.length - 1;
  const summary = data.filter((row) => chart.series.some((s) => Number(row[s]))).slice(0, 6).map((row) => `${row._x} ${chart.series.map((s) => valueText(row[s])).join(" / ")}`).join(", ");

  return (
    <div className="h-full min-h-40" role="img" aria-label={summary}>
      <ResponsiveContainer width="100%" height="100%">
        {chart.type === "line" ? (
          <LineChart data={data} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-slate-200)" />
            <XAxis dataKey="_x" tickLine={false} axisLine={{ stroke: "var(--color-slate-400)" }} tick={AXIS} minTickGap={16} />
            <YAxis width={50} tickLine={false} axisLine={false} tick={AXIS} tickFormatter={money ? inrShort : undefined} />
            <Tooltip content={tip} cursor={{ stroke: "var(--color-slate-400)" }} />
            {chart.series.length > 1 && <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: "var(--color-slate-700)" }} />}
            {chart.series.map((s, i) => <Line key={s} type="monotone" dataKey={s} name={seriesName(s)} stroke={SERIES[i]} strokeWidth={2} dot={false} animationDuration={700} />)}
          </LineChart>
        ) : (
          <BarChart data={data} layout={sideways ? "vertical" : "horizontal"} barGap={2}
            margin={sideways ? { top: 4, right: 76, bottom: 4, left: 0 } : { top: labelled ? 22 : 10, right: 8, bottom: 0, left: 0 }}>
            {!sideways && <CartesianGrid vertical={false} stroke="var(--color-slate-200)" />}
            {sideways ? (
              <>
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="_x" width={compact ? 80 : 110} tickLine={false} axisLine={false} tick={AXIS} interval={0} />
              </>
            ) : (
              <>
                <XAxis dataKey="_x" tickLine={false} axisLine={{ stroke: "var(--color-slate-400)" }} tick={AXIS} minTickGap={8} />
                <YAxis width={50} tickLine={false} axisLine={false} tick={AXIS} tickFormatter={money ? inrShort : undefined} />
              </>
            )}
            <Tooltip content={tip} cursor={{ fill: "var(--color-slate-100)" }} />
            {chart.series.length > 1 && <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: "var(--color-slate-700)" }} />}
            {chart.series.map((s, i) => (
              <Bar key={s} dataKey={s} name={seriesName(s)} fill={SERIES[i]} stackId={chart.stacked ? "a" : undefined} maxBarSize={sideways ? 22 : 40} animationDuration={700}
                radius={chart.stacked && i !== last ? 0 : sideways ? [0, 4, 4, 0] : [4, 4, 0, 0]}>
                {labelled && (!chart.stacked || i === last) && (
                  <LabelList dataKey={chart.stacked ? "_total" : s} position={sideways ? "right" : "top"} formatter={valueText}
                    style={{ fill: "var(--color-slate-800)", fontSize: 11, fontWeight: 600 }} />
                )}
              </Bar>
            ))}
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

export function ViewStats({ view, compact = false }: { view: View; compact?: boolean }) {
  const { label, cell } = useViewText();
  return (
    <dl className={`grid gap-2 ${compact ? "grid-cols-2" : "grid-cols-2 xl:grid-cols-4"}`}>
      {view.stats.map((stat, i) => (
        <div key={stat.key} className="stat-in rounded-xl border border-slate-200 bg-white px-3 py-2" style={{ animationDelay: `${i * 70}ms` }}>
          <dt className="truncate text-xs font-semibold uppercase tracking-wide text-slate-600">{label(stat.key)}</dt>
          <dd className={`truncate font-extrabold tabular-nums ${compact ? "text-base" : "text-xl"}`}>{cell(stat.key, stat.value, stat.money)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ViewTable({ view }: { view: View }) {
  const { t } = useI18n();
  const { label, cell } = useViewText();
  if (!view.rows.length) return <p className="py-6 text-center text-slate-600">{t.board.none}</p>;
  return (
    <table className="w-full text-sm">
      <thead className="sticky top-0 z-10 bg-white">
        <tr className="border-b border-slate-300 text-left">
          {view.columns.map((c) => <th key={c.key} scope="col" className={`px-2 py-1.5 font-bold text-slate-700 ${c.money ? "text-right" : ""}`}>{label(c.key)}</th>)}
        </tr>
      </thead>
      <tbody>
        {view.rows.map((row, i) => (
          <tr key={i} className="row-in border-b border-slate-100 last:border-0 hover:bg-slate-50" style={{ animationDelay: `${Math.min(i, 20) * 25}ms` }}>
            {view.columns.map((c) => (
              <td key={c.key} className={`px-2 py-1.5 ${c.money ? "text-right font-semibold tabular-nums" : ""} ${c.key === "text" || c.key === "note" ? "max-w-[22rem] break-words" : "whitespace-nowrap"}`}>
                {cell(c.key, row[c.key], c.money)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The big screen on the board: what was just asked for. */
export default function ViewDisplay({ view, onClose, onPin, pinned, ghost }: { view: View; onClose?: () => void; onPin?: () => void; pinned?: boolean; ghost?: boolean }) {
  const { v, title, period } = useViewText();
  const hasChart = Boolean(view.chart && (view.chart.data ?? view.rows).length);
  return (
    <section data-testid={ghost ? undefined : "screen"} data-view={view.view} aria-label={ghost ? undefined : v.screen} className="stage-in flex h-full min-h-0 flex-col gap-3 rounded-3xl border border-slate-200 bg-slate-50 p-4 shadow-lg">
      <header className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-wider text-brand-dark">{v.screen}</p>
          <h3 className="truncate text-xl font-extrabold">{title(view)}</h3>
          {(period(view) || view.phone) && (
            <p className="text-sm text-slate-600">{[period(view), view.phone && `+${view.phone}`].filter(Boolean).join(" · ")}</p>
          )}
        </div>
        {onPin && (
          <button type="button" onClick={onPin} disabled={pinned}
            className="flex min-h-10 items-center gap-1.5 rounded-xl border border-brand px-3 text-sm font-bold text-brand-dark transition hover:bg-brand hover:text-white disabled:border-green-600 disabled:text-green-700 disabled:hover:bg-transparent">
            <PinIcon className="size-4" /> {pinned ? v.pinned : v.pin}
          </button>
        )}
        {onClose && (
          <button type="button" onClick={onClose} className="flex size-10 items-center justify-center rounded-xl border border-slate-300 text-slate-700 hover:bg-white">
            <X className="size-5" /><span className="sr-only">{v.close}</span>
          </button>
        )}
      </header>
      <ViewStats view={view} />
      <div className={`grid min-h-0 flex-1 gap-3 ${hasChart ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" : ""}`}>
        {hasChart && <div className="min-h-56 rounded-2xl border border-slate-200 bg-white p-2 lg:min-h-0"><ViewChart view={view} /></div>}
        <div className="relative max-h-80 min-h-0 overflow-auto rounded-2xl border border-slate-200 bg-white lg:max-h-none" tabIndex={0} aria-label={title(view)}>
          <ViewTable view={view} />
        </div>
      </div>
    </section>
  );
}
