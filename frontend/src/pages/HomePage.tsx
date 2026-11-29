import { BookOpenText, ChartColumn, FileSpreadsheet, IndianRupee, Mic, Package, ShieldCheck, Sparkles, Truck } from "lucide-react";
import { useSyncExternalStore } from "react";
import ExcelButton from "../components/ExcelButton";
import { api } from "../lib/api";
import { inr } from "../lib/format";
import { geminiKey, onGeminiKeyChange } from "../lib/gemini";
import { useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";
import type { TabId } from "../App";

const FEATURE_LOOK = [
  { icon: BookOpenText, tab: "udhaar", color: "bg-red-50 text-red-700" },
  { icon: Package, tab: "stock", color: "bg-amber-50 text-amber-800" },
  { icon: Truck, tab: "order", color: "bg-sky-50 text-sky-800" },
  { icon: ChartColumn, tab: "hisaab", color: "bg-violet-50 text-violet-800" },
  { icon: IndianRupee, tab: "bolo", color: "bg-green-50 text-green-800" },
  { icon: FileSpreadsheet, tab: "shabd", color: "bg-emerald-50 text-emerald-800" },
] as const;

function Heading({ children }: { children: string }) {
  return <h2 className="mb-3 mt-8 text-xl font-extrabold tracking-tight">{children}</h2>;
}

export default function HomePage({ version, onOpen }: { version: number; onOpen: (tab: TabId) => void }) {
  const { t } = useI18n();
  const { data: today } = useData(api.today, [version]);
  const hasKey = Boolean(useSyncExternalStore(onGeminiKeyChange, geminiKey));
  const h = t.home;

  return (
    <div>
      <div className="lg:grid lg:grid-cols-4 lg:gap-4">
        <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-teal-900 to-teal-800 p-5 text-white shadow-lg md:p-8 lg:col-span-3 lg:p-10">
          <div className="md:flex md:items-center md:gap-8">
            <img src="/logo.svg" alt="" className="size-20 shrink-0 rounded-2xl shadow-md ring-2 ring-white/20 lg:size-28" />
            <div>
              <h2 className="mt-4 text-3xl font-extrabold leading-tight md:mt-0 md:text-4xl">{h.title}</h2>
              <p className="mt-3 text-base leading-relaxed text-teal-50 md:text-lg">{h.about}</p>
              <button
                onClick={() => onOpen("bolo")}
                className="mt-5 flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-amber-400 text-lg font-extrabold text-slate-900 shadow active:scale-[0.98] md:w-72"
              >
                <Mic className="size-6" /> {h.start}
              </button>
            </div>
          </div>
        </section>

        {today && (
          <section aria-label={t.statsTitle} className="mt-4 grid grid-cols-3 gap-2 lg:mt-0 lg:grid-cols-1 lg:gap-4">
            {[
              { label: t.sales, value: today.total_sales, color: "text-slate-900", edge: "border-t-brand" },
              { label: t.totalPending, value: today.total_outstanding, color: "text-red-700", edge: "border-t-red-600" },
              { label: t.collected, value: today.payments_collected, color: "text-green-700", edge: "border-t-green-600" },
            ].map((stat) => (
              <div key={stat.label} className={`flex flex-col justify-center rounded-2xl border border-t-4 border-slate-200 bg-white p-3 shadow-sm lg:px-6 ${stat.edge}`}>
                <p className="text-xs font-semibold leading-tight text-slate-600 lg:text-sm">{stat.label}</p>
                <p className={`mt-1 text-lg font-extrabold md:text-2xl lg:text-3xl ${stat.color}`}>{inr(stat.value)}</p>
              </div>
            ))}
          </section>
        )}
      </div>

      <div className="lg:grid lg:grid-cols-2 lg:gap-6">
        <section className="lg:flex lg:flex-col">
          <Heading>{h.problemTitle}</Heading>
          <p className="rounded-2xl border border-slate-200 bg-white p-4 leading-relaxed shadow-sm lg:flex-1 lg:p-6 lg:text-lg">{h.problem}</p>
        </section>
        <section>
          <Heading>{h.howTitle}</Heading>
          <ol className="grid gap-3">
            {h.steps.map(([title, body], i) => (
              <li key={title} className="flex gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand font-extrabold text-white">{i + 1}</span>
                <div>
                  <p className="font-bold">{title}</p>
                  <p className="text-sm text-slate-600">{body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <Heading>{h.featuresTitle}</Heading>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {h.features.map(([title, body], i) => {
          const { icon: Icon, tab, color } = FEATURE_LOOK[i];
          return (
            <button
              key={title}
              onClick={() => onOpen(tab)}
              className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-brand hover:shadow-md active:scale-[0.98]"
            >
              <span className={`mb-2 flex size-11 items-center justify-center rounded-xl ${color}`}>
                <Icon className="size-6" />
              </span>
              <span className="block break-words font-bold leading-snug">{title}</span>
              <span className="mt-1 block text-sm leading-snug text-slate-600">{body}</span>
            </button>
          );
        })}
      </div>

      <div className="lg:grid lg:grid-cols-3 lg:gap-4">
      <section>
      <Heading>{h.sayTitle}</Heading>
      <ul className="space-y-2">
        {t.examples.map((example) => (
          <li key={example} className="flex items-center gap-2 rounded-xl bg-brand-soft px-3 py-2 font-semibold text-brand-dark">
            <Mic className="size-4 shrink-0" /> “{example}”
          </li>
        ))}
      </ul>
      </section>

      <section className="mt-8 rounded-2xl border border-violet-200 bg-violet-50 p-4 lg:p-6">
        <p className="flex items-center gap-2 text-lg font-bold text-violet-900">
          <Sparkles className="size-5 shrink-0" /> {h.geminiTitle}
        </p>
        <p className="mt-1 text-violet-950">{h.geminiBody}</p>
        <button onClick={() => onOpen("bolo")} className="mt-3 min-h-11 rounded-xl bg-violet-700 px-4 font-bold text-white">
          {hasKey ? t.geminiOn : h.geminiAction}
        </button>
      </section>

      <section className="mt-4 rounded-2xl border border-green-200 bg-green-50 p-4 lg:mt-8 lg:p-6">
        <p className="flex items-center gap-2 text-lg font-bold text-green-900">
          <ShieldCheck className="size-5 shrink-0" /> {h.safeTitle}
        </p>
        <p className="mb-3 mt-1 text-green-950">{h.safeBody}</p>
        <ExcelButton />
      </section>
      </div>
    </div>
  );
}
