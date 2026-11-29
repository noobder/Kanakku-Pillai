import { AlertTriangle } from "lucide-react";
import { Card, ErrorNote, Loading, SectionTitle } from "../components/ui";
import { api } from "../lib/api";
import { inr, num } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";

export default function StockPage({ version }: { version: number }) {
  const { t } = useI18n();
  const { data, error } = useData(api.items, [version]);
  if (!data) return error ? <ErrorNote message={error} /> : <Loading />;

  const sorted = [...data].sort((a, b) => (a.days_left ?? Infinity) - (b.days_left ?? Infinity));
  const reorder = sorted.filter((item) => item.low_stock);

  return (
    <div>
      <ErrorNote message={error} />
      <Card className="!border-amber-200 bg-brand-soft">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-bold text-brand-dark">
          <AlertTriangle className="size-5" /> {t.reorderTitle}
        </h2>
        {reorder.length === 0 && <p>{t.stockEnough}</p>}
        <ul className="grid gap-x-10 gap-y-1 lg:grid-cols-3">
          {reorder.map((item) => (
            <li key={item.id} className="flex justify-between gap-3">
              <span className="font-semibold">{item.name}</span>
              <span className="text-right">{t.orderQty(`${num(item.suggested_qty)} ${t.units[item.unit] ?? item.unit}`)}</span>
            </li>
          ))}
        </ul>
      </Card>

      <SectionTitle>{t.allStock}</SectionTitle>
      <div className="grid gap-2 md:grid-cols-2 lg:gap-3 xl:grid-cols-3">
        {sorted.map((item) => (
          <Card key={item.id}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-lg font-semibold">{item.name}</p>
              {item.low_stock && (
                <span className="shrink-0 rounded-full bg-red-600 px-3 py-1 text-xs font-bold text-white">{t.lowStock}</span>
              )}
            </div>
            <div className="flex items-end justify-between gap-2">
              <p className="text-2xl font-extrabold">
                {num(item.qty)} <span className="text-base font-medium text-slate-600">{t.units[item.unit] ?? item.unit}</span>
              </p>
              <p className="text-right text-sm text-slate-600">
                {inr(item.price)} / {t.units[item.unit] ?? item.unit}
                <br />
                {t.perDay(num(item.avg_daily_sales))}
              </p>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
