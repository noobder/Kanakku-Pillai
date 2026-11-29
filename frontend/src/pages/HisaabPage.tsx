import { Volume2 } from "lucide-react";
import { useEffect } from "react";
import SalesChart from "../components/SalesChart";
import { Card, ErrorNote, Loading, SectionTitle } from "../components/ui";
import { api } from "../lib/api";
import { summarySpeech } from "../lib/commands";
import { dayLabel, inr } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";
import { speak, stopSpeaking } from "../lib/voice";
import { useData } from "../lib/useData";

export default function HisaabPage({ version }: { version: number }) {
  const { lang, t } = useI18n();
  const today = useData(api.today, [version]);
  const week = useData(api.week, [version]);
  useEffect(() => stopSpeaking, []);

  const s = today.data;
  if (!s) return today.error ? <ErrorNote message={today.error} /> : <Loading />;

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start lg:gap-6">
      <div>
      <ErrorNote message={today.error ?? week.error} />
      <button
        onClick={() => void speak(summarySpeech(s, t), lang)}
        className="flex min-h-16 w-full items-center justify-center gap-3 rounded-2xl bg-brand-dark text-xl font-bold text-white active:opacity-90"
      >
        <Volume2 className="size-7" /> {t.listen}
      </button>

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
    </div>
  );
}
