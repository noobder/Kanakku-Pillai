import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import type { DaySales } from "../lib/api";
import { dayLabel, inr, inrShort } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";

function Details({ active, payload }: TooltipContentProps) {
  const { t } = useI18n();
  const day = payload?.[0]?.payload as (DaySales & { label: string }) | undefined;
  if (!active || !day) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-2 text-sm shadow-md">
      <p className="font-bold">{day.label}: {inr(day.total)}</p>
      <p className="text-slate-600">{t.cash} {inr(day.cash)}</p>
      <p className="text-slate-600">{t.upi} {inr(day.upi)}</p>
      <p className="text-slate-600">{t.udhaar} {inr(day.credit)}</p>
    </div>
  );
}

export default function SalesChart({ days }: { days: DaySales[] }) {
  const { lang, t } = useI18n();
  const rows = days.map((d) => ({ ...d, label: dayLabel(d.date, languageInfo(lang).locale, t.today) }));
  return (
    <div className="h-60" role="img" aria-label={t.chartLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--color-slate-200)" />
          <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "var(--color-slate-400)" }} tick={{ fontSize: 12, fill: "var(--color-slate-600)" }} interval={0} />
          <YAxis width={44} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "var(--color-slate-600)" }} tickFormatter={inrShort} />
          <Tooltip content={Details} cursor={{ fill: "var(--color-slate-100)" }} />
          <Bar dataKey="total" fill="var(--color-brand)" radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
