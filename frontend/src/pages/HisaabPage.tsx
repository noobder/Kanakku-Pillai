import SalesChart from "../components/SalesChart";
import { Card, ErrorNote, Loading, SectionTitle } from "../components/ui";
import { api } from "../lib/api";
import { dateLabel, dayLabel, inr, num } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";

export default function HisaabPage({ version }: { version: number }) {
  const { lang, t } = useI18n();
  const today = useData(api.today, [version]);
  const week = useData(api.week, [version]);
  const items = useData(api.items, [version]);

  const s = today.data;
  if (!s) return today.error ? <ErrorNote message={today.error} /> : <Loading />;

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start lg:gap-6">
      <div>
      <ErrorNote message={today.error ?? week.error} />
      <SectionTitle>{t.accountsToday}</SectionTitle>
      <Card>
        <p className="text-slate-600">{t.totalSales}</p>
        <p className="text-4xl font-extrabold">{inr(s.total_sales)}</p>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          {([[t.cash, s.cash], [t.upi, s.upi], [t.udhaar, s.credit]] as const).map(([label, value]) => (
            <div key={label} className="rounded-xl bg-slate-50 py-2">
              <p className="text-sm text-slate-600">{label}</p>
              <p className="font-bold">{inr(value)}</p>
            </div>
          ))}
        </div>
      </Card>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-green-50 p-3 text-green-700">
          <p className="text-sm font-medium">{t.collectedToday}</p>
          <p className="text-2xl font-extrabold">{inr(s.payments_collected)}</p>
        </div>
        <div className="rounded-2xl bg-red-50 p-3 text-red-700">
          <p className="text-sm font-medium">{t.totalPending}</p>
          <p className="text-2xl font-extrabold">{inr(s.total_outstanding)}</p>
        </div>
      </div>

      </div>

      <div className="lg:rounded-3xl lg:border lg:border-slate-200 lg:bg-white lg:p-6 lg:shadow-sm">
      <h2 className="mb-3 mt-5 text-lg font-bold lg:mt-0">{t.week}</h2>
      {!week.data && !week.error && <Loading />}
      {week.data && (
        <>
          <SalesChart days={week.data} />
          <details className="mt-2">
            <summary className="min-h-11 cursor-pointer py-2 font-semibold text-brand-dark">{t.showTable}</summary>
            <table className="w-full text-right text-sm">
              <thead className="text-slate-600">
                <tr>
                  <th className="py-1 text-left">{t.day}</th>
                  <th>{t.cash}</th>
                  <th>{t.upi}</th>
                  <th>{t.udhaar}</th>
                  <th>{t.total}</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {week.data.map((day) => (
                  <tr key={day.date} className="border-t border-slate-100">
                    <td className="py-1.5 text-left">{dayLabel(day.date, languageInfo(lang).locale, t.today)}</td>
                    <td>{inr(day.cash)}</td>
                    <td>{inr(day.upi)}</td>
                    <td>{inr(day.credit)}</td>
                    <td className="font-bold">{inr(day.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
      </div>

      <div className="mt-6 lg:col-span-2">
        <SectionTitle>{t.past.forecast}</SectionTitle>
        <Card>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t.past.forecast}>
            <table className="w-full text-right text-sm" data-testid="forecast">
              <thead className="text-slate-600">
                <tr>
                  <th className="py-1 text-left">{t.past.product}</th>
                  <th className="px-2">{t.past.left}</th>
                  <th className="px-2">{t.past.sold}</th>
                  <th className="px-2">{t.past.perDay}</th>
                  <th className="px-2">{t.past.out}</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {[...(items.data ?? [])].sort((a, b) => (a.days_left ?? Infinity) - (b.days_left ?? Infinity)).map((item) => (
                  <tr key={item.id} className="border-t border-slate-100">
                    <td className="py-1.5 text-left font-semibold">{item.name}</td>
                    <td className="px-2">{num(item.qty)} {t.units[item.unit] ?? item.unit}</td>
                    <td className="px-2">{num(item.sold_30)}</td>
                    <td className="px-2">{num(item.per_day)}{item.rate_from === "typed" && <span className="block text-xs text-slate-600">{t.past.guess}</span>}</td>
                    <td className={`px-2 font-bold ${item.low_stock ? "text-red-700" : ""}`}>{item.runs_out_on ? dateLabel(item.runs_out_on, languageInfo(lang).locale) : t.past.noSales}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
