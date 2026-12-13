import { Package, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { Item } from "../lib/api";
import { inr, num } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { localName } from "../lib/names";

type Level = "out" | "low" | "ok";

const levelOf = (item: Item): Level => (item.qty <= 0 ? "out" : item.low_stock ? "low" : "ok");
const ORDER: Record<Level, number> = { out: 0, low: 1, ok: 2 };
const PILL: Record<Level, string> = {
  out: "bg-red-50 text-red-700",
  low: "bg-amber-50 text-amber-800",
  ok: "bg-green-50 text-green-700",
};

/** Every product at a glance on Home: price and what is left. Sold-out and low products come first. */
export default function StockGlance({ items }: { items?: Item[] }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");

  const sorted = useMemo(
    () => [...(items ?? [])].sort((a, b) => ORDER[levelOf(a)] - ORDER[levelOf(b)] || a.name.localeCompare(b.name)),
    [items],
  );
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return words ? sorted.filter((i) => i.name.toLowerCase().includes(words) || localName(i.name).toLowerCase().includes(words)) : sorted;
  }, [sorted, query]);
  const out = sorted.filter((i) => levelOf(i) === "out").length;
  const low = sorted.filter((i) => levelOf(i) === "low").length;

  return (
    <div data-testid="stock-glance" className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex flex-wrap gap-2 text-sm font-semibold">
        <span className="rounded-full bg-slate-100 px-3 py-1">{t.glance.count(sorted.length)}</span>
        {low > 0 && <span className={`rounded-full px-3 py-1 ${PILL.low}`}>{t.glance.low(low)}</span>}
        {out > 0 && <span className={`rounded-full px-3 py-1 ${PILL.out}`}>{t.glance.out(out)}</span>}
      </div>
      {sorted.length > 6 && (
        <label className="mb-2 flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 focus-within:border-brand">
          <Search className="size-4 shrink-0 text-slate-500" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.glance.search}
            aria-label={t.glance.search}
            className="min-w-0 flex-1 bg-transparent outline-none"
          />
        </label>
      )}
      {!items && <p className="text-slate-600">…</p>}
      {items && sorted.length === 0 && (
        <p className="flex items-center gap-2 text-slate-600"><Package className="size-4" aria-hidden /> {t.glance.none}</p>
      )}
      {items && sorted.length > 0 && shown.length === 0 && <p className="text-slate-600">{t.glance.noMatch}</p>}
      <ul tabIndex={0} className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto pr-1 pb-24 outline-none focus-visible:ring-2 focus-visible:ring-brand" aria-label={t.glance.title}>
        {shown.map((item) => {
          const level = levelOf(item);
          const unit = t.units[item.unit] ?? item.unit;
          return (
            <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate font-semibold">{localName(item.name)}</p>
                <p className="text-sm text-slate-600">{t.glance.price(inr(item.price), unit)}</p>
              </div>
              <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-bold tabular-nums ${PILL[level]}`}>
                {level === "out" ? t.glance.soldOut : `${num(item.qty)} ${unit}`}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
