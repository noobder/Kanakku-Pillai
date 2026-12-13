// Draws anything the owner asked to see (a View from the backend): the key figures, a chart and the full table.
// Every number comes from the books; values are printed as labels or in the table, so colour is never the only key.
import { Pin as PinIcon, X } from "lucide-react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
  type TooltipContentProps,
} from "recharts";
import { MONTH_VIEWS, type View, type ViewRow } from "../lib/api";
import { inr, inrShort } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";
import { localName } from "../lib/names";

const AXIS = { fontSize: 12, fill: "var(--color-slate-600)" };
const SERIES = ["var(--color-series-1)", "var(--color-series-2)", "var(--color-series-3)"];
// Pie slices: the three series colours, then more that stay apart from them and from each other.
const SLICES = [...SERIES, "#8b5cf6", "#d4a106", "#db2777", "#0891b2", "#64748b"];
// A colour the owner asked for ("show it in green"), for the first series.
const NAMED: Record<string, string> = {
  blue: "#3b82f6", green: "#16a34a", red: "#dc2626", orange: "#ea580c", purple: "#8b5cf6", teal: "#0d9488", pink: "#db2777", grey: "#64748b",
};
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
    return localName(value);
  };
  const title = (view: View) => view.view === "custom" || view.view === "analysis" ? (view.subject ?? v.title.custom)
    : `${v.title[view.view] ?? view.view}${view.subject && !MONTH_VIEWS.includes(view.view) ? `: ${localName(view.subject)}` : ""}`;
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
    _x: localName(dateText(String(row[chart.x] ?? ""))),
  }));
  if (!data.length) return null;
  const money = chart.money ?? chart.series.some((s) => MONEY_SERIES.has(s));
  const seriesName = (s: string) => view.columns.find((c) => c.key === s)?.label || label(s === "value" && chart.name ? chart.name : s);
  const tip = (props: TooltipContentProps) => <Tip {...props} money={money} />;
  const sideways = chart.horizontal ?? chart.x === "name"; // names read best down the side
  const colours = chart.color && NAMED[chart.color] ? [NAMED[chart.color], ...SERIES.slice(1)] : SERIES;
  const slices = chart.color && NAMED[chart.color] ? [NAMED[chart.color], ...SLICES.filter((c) => c !== NAMED[chart.color!])] : SLICES;
  // Room for the longest name down the side, so "Ramesh Kumar" stays on one line.
  const nameWidth = Math.min(compact ? 110 : 170, Math.max(60, Math.max(...data.map((row) => row._x.length)) * 7 + 12));
  const labelled = data.length <= (compact ? 8 : 14);
  const valueText = (value: unknown) => (money ? inr(Number(value)) : cell("", Number(value)));
  const last = chart.series.length - 1;
  const summary = data.filter((row) => chart.series.some((s) => Number(row[s]))).slice(0, 6).map((row) => `${row._x} ${chart.series.map((s) => valueText(row[s])).join(" / ")}`).join(", ");

  return (
    <div className="h-full min-h-40" role="img" aria-label={summary}>
      <ResponsiveContainer width="100%" height="100%">
        {chart.type === "pie" ? (
          <PieChart margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
            <Tooltip content={tip} />
            <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: "var(--color-slate-700)" }} />
            <Pie data={data} dataKey={chart.series[0]} nameKey="_x" innerRadius="45%" outerRadius="80%" paddingAngle={1} animationDuration={700}
              label={compact ? false : ({ value }) => valueText(value)} labelLine={false}>
              {data.map((row, i) => <Cell key={row._x} fill={slices[i % slices.length]} stroke="var(--color-white, #fff)" />)}
            </Pie>
          </PieChart>
        ) : chart.type === "area" ? (
          <AreaChart data={data} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-slate-200)" />
            <XAxis dataKey="_x" tickLine={false} axisLine={{ stroke: "var(--color-slate-400)" }} tick={AXIS} minTickGap={16} />
            <YAxis width={50} tickLine={false} axisLine={false} tick={AXIS} tickFormatter={money ? inrShort : undefined} />
            <Tooltip content={tip} cursor={{ stroke: "var(--color-slate-400)" }} />
            {chart.series.length > 1 && <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: "var(--color-slate-700)" }} />}
            {chart.series.map((s, i) => <Area key={s} type="monotone" dataKey={s} name={seriesName(s)} stroke={colours[i]} fill={colours[i]} fillOpacity={0.18} strokeWidth={2} stackId={chart.stacked ? "a" : undefined} animationDuration={700} />)}
          </AreaChart>
        ) : chart.type === "line" ? (
          <LineChart data={data} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-slate-200)" />
            <XAxis dataKey="_x" tickLine={false} axisLine={{ stroke: "var(--color-slate-400)" }} tick={AXIS} minTickGap={16} />
            <YAxis width={50} tickLine={false} axisLine={false} tick={AXIS} tickFormatter={money ? inrShort : undefined} />
            <Tooltip content={tip} cursor={{ stroke: "var(--color-slate-400)" }} />
            {chart.series.length > 1 && <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: "var(--color-slate-700)" }} />}
            {chart.series.map((s, i) => <Line key={s} type="monotone" dataKey={s} name={seriesName(s)} stroke={colours[i]} strokeWidth={2} dot={false} animationDuration={700} />)}
          </LineChart>
        ) : (
          <BarChart data={data} layout={sideways ? "vertical" : "horizontal"} barGap={2}
            margin={sideways ? { top: 4, right: 76, bottom: 4, left: 0 } : { top: labelled ? 22 : 10, right: 8, bottom: 0, left: 0 }}>
            {!sideways && <CartesianGrid vertical={false} stroke="var(--color-slate-200)" />}
            {sideways ? (
              <>
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="_x" width={nameWidth} tickLine={false} axisLine={false} tick={AXIS} interval={0} />
              </>
            ) : (
              <>
                <XAxis dataKey="_x" tickLine={false} axisLine={{ stroke: "var(--color-slate-400)" }} tick={AXIS} minTickGap={8} />
                <YAxis width={50} tickLine={false} axisLine={false} tick={AXIS} tickFormatter={money ? inrShort : undefined} />
              </>
            )}
            <Tooltip content={tip} cursor={{ fill: "var(--color-slate-400)", fillOpacity: 0.15 }} />
            {chart.series.length > 1 && <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: "var(--color-slate-700)" }} />}
            {chart.series.map((s, i) => (
              <Bar key={s} dataKey={s} name={seriesName(s)} fill={colours[i]} stackId={chart.stacked ? "a" : undefined} maxBarSize={sideways ? 22 : 40} animationDuration={700}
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
          <dt className="truncate text-xs font-semibold uppercase tracking-wide text-slate-600">{stat.label || label(stat.key)}</dt>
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
          {view.columns.map((c) => <th key={c.key} scope="col" className={`px-2 py-1.5 font-bold text-slate-700 ${c.money ? "text-right" : ""}`}>{c.label || label(c.key)}</th>)}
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
  const parts = view.parts?.length ? view.parts : ["stats", "chart", "table"];
  const hasChart = parts.includes("chart") && Boolean(view.chart && (view.chart.data ?? view.rows).length);
  const hasTable = parts.includes("table") || (!hasChart && !parts.includes("stats"));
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
      {view.answer && <p data-testid="analyst-answer" className="rounded-2xl bg-brand-soft px-4 py-3 text-lg font-semibold leading-snug text-slate-900">{view.answer}</p>}
      {parts.includes("stats") && view.stats.length > 0 && <ViewStats view={view} />}
      {(hasChart || hasTable) && (
        <div className={`grid min-h-0 flex-1 gap-3 ${hasChart && hasTable ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" : ""}`}>
          {hasChart && <div data-testid="view-chart" className={`rounded-2xl border border-slate-200 bg-white p-2 lg:min-h-0 ${hasTable ? "min-h-56" : "min-h-80"}`}><ViewChart view={view} /></div>}
          {hasTable && (
            <div data-testid="view-table" className="relative max-h-80 min-h-0 overflow-auto rounded-2xl border border-slate-200 bg-white lg:max-h-none" tabIndex={0} aria-label={title(view)}>
              <ViewTable view={view} />
            </div>
          )}
        </div>
      )}
      {view.sql && !ghost && (
        <details className="shrink-0 text-sm text-slate-600">
          <summary className="cursor-pointer font-semibold">{v.howWorked}</summary>
          <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap rounded-xl bg-white p-2 font-mono text-xs text-slate-700">{view.sql}</pre>
        </details>
      )}
    </section>
  );
}
