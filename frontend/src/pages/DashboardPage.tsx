import { AlertTriangle, BellRing, CheckCircle2, Mic, PackagePlus, Upload, UserPlus, IndianRupee, Wallet, Users, PackageMinus, Presentation } from "lucide-react";
import type { ReactNode } from "react";
import type { TabId } from "../App";
import ExcelButton from "../components/ExcelButton";
import SalesChart from "../components/SalesChart";
import Team from "../components/Team";
import { Card, ErrorNote, Loading } from "../components/ui";
import { api, type ActivityEntry, type Alert, type User } from "../lib/api";
import { inr, num, when } from "../lib/format";
import { languageInfo, useI18n, type Strings } from "../lib/i18n";
import { useData } from "../lib/useData";

const ALERT_TAB: Record<Alert["type"], TabId> = {
  out_of_stock: "stock", low_stock: "stock", overdue: "udhaar", high_credit: "udhaar", approvals: "shabd", failed_logins: "shabd", approve_order: "order", order_draft: "order", supplier_due: "order",
};

function alertText(t: Strings, alert: Alert): string {
  const a = t.dash.alert;
  switch (alert.type) {
    case "out_of_stock": return a.outOfStock(alert.name!);
    case "low_stock":
      return alert.days != null && alert.days < 3
        ? a.lowStock(alert.name!, num(alert.days))
        : a.onlyLeft(alert.name!, `${num(alert.qty ?? 0)} ${t.units[alert.unit ?? ""] ?? alert.unit}`);
    case "overdue": return a.overdue(alert.name!, inr(alert.amount!), alert.days!);
    case "high_credit": return a.highCredit(alert.name!, inr(alert.amount!));
    case "approvals": return a.approvals(alert.count!);
    case "failed_logins": return a.failedLogins(alert.count!);
    case "approve_order": return a.approveOrder(alert.name!);
    case "order_draft": return a.orderDraft(alert.name!, alert.count!);
    case "supplier_due": return a.supplierDue(alert.name!, inr(alert.amount!));
  }
}

function activityText(t: Strings, entry: ActivityEntry): string {
  const d = entry.detail as Record<string, never>;
  const write = t.dash.did[entry.action];
  return write ? write(d, inr) : entry.action;
}

function Stat({ icon, label, value, hint, color, onClick }: { icon: ReactNode; label: string; value: string; hint: string; color: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className={`tile rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm lg:p-5`}>
      <span className={`mb-3 flex size-11 items-center justify-center rounded-2xl ${color}`}>{icon}</span>
      <span className="block text-sm font-semibold leading-tight text-slate-600">{label}</span>
      <span className="mt-1 block text-2xl font-extrabold tracking-tight text-slate-900 lg:text-3xl">{value}</span>
      <span className="mt-1 block text-xs text-slate-600">{hint}</span>
    </button>
  );
}

function Action({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="tile flex min-h-20 flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-3 text-center text-sm font-bold shadow-sm sm:flex-row sm:justify-start sm:text-left">
      <span className="chip-icon">{icon}</span>
      {label}
    </button>
  );
}

interface Props {
  user: User;
  version: number;
  onOpen: (tab: TabId, intent?: "add-product" | "upload" | "add-customer") => void;
  onChanged: () => void;
}

export default function DashboardPage({ user, version, onOpen, onChanged }: Props) {
  const { lang, t } = useI18n();
  const d = t.dash;
  const master = user.role === "master";
  const { data, error } = useData(api.dashboard, [version]);
  const activity = useData(() => (master ? api.activity() : Promise.resolve([])), [version, master]);

  if (!data) return error ? <ErrorNote message={error} /> : <Loading />;
  const low = data.alerts.filter((a) => a.type === "low_stock" || a.type === "out_of_stock").length;

  return (
    <div className="space-y-5 [overflow-wrap:anywhere]">
      <ErrorNote message={error} />
      <div>
        <h2 className="text-2xl font-extrabold">{d.hello(user.name)}</h2>
        <p className="text-slate-600">{new Date().toLocaleDateString(languageInfo(lang).locale, { weekday: "long", day: "numeric", month: "long" })}</p>
      </div>

      <section aria-label={t.statsTitle} className="grid grid-cols-2 gap-3 lg:grid-cols-4 [&>*]:min-w-0">
        <Stat icon={<IndianRupee />} label={d.sold} value={inr(data.today.total_sales)} hint={d.soldHint(inr(data.today.cash), inr(data.today.upi), inr(data.today.credit))} color="bg-brand-soft text-brand-dark" onClick={() => onOpen("hisaab")} />
        <Stat icon={<Wallet />} label={d.received} value={inr(data.today.payments_collected)} hint={d.receivedHint} color="bg-green-50 text-green-700" onClick={() => onOpen("hisaab")} />
        <Stat icon={<Users />} label={d.owed} value={inr(data.today.total_outstanding)} hint={d.owedHint(data.customers_owing)} color="bg-red-50 text-red-700" onClick={() => onOpen("udhaar")} />
        <Stat icon={<PackageMinus />} label={d.running} value={String(low)} hint={d.runningHint(data.products)} color="bg-amber-50 text-amber-800" onClick={() => onOpen("stock")} />
      </section>

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Action icon={<Mic />} label={d.speak} onClick={() => onOpen("bolo")} />
        <Action icon={<PackagePlus />} label={d.addProduct} onClick={() => onOpen("stock", "add-product")} />
        <Action icon={<Upload />} label={d.upload} onClick={() => onOpen("stock", "upload")} />
        <Action icon={<UserPlus />} label={t.addCustomer} onClick={() => onOpen("udhaar", "add-customer")} />
        <div className="col-span-2 sm:col-span-1"><Action icon={<Presentation />} label={t.board.title} onClick={() => onOpen("board")} /></div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start [&>*]:min-w-0">
        <Card>
          <h3 className="mb-2 flex items-center gap-2 text-lg font-bold"><BellRing className="size-5 text-amber-600" /> {d.attention}</h3>
          {data.alerts.length === 0 && <p className="flex items-center gap-2 font-medium text-green-800"><CheckCircle2 className="size-5" /> {d.allGood}</p>}
          <ul className="max-h-80 space-y-2 overflow-y-auto" tabIndex={0} aria-label={d.attention}>
            {data.alerts.map((alert, i) => (
              <li key={i}>
                <button onClick={() => onOpen(ALERT_TAB[alert.type])} className={`flex w-full items-start gap-2 rounded-xl p-3 text-left font-medium ${alert.level === "high" ? "bg-red-50 text-red-900" : "bg-amber-50 text-amber-900"}`}>
                  <AlertTriangle className="mt-0.5 size-5 shrink-0" /> {alertText(t, alert)}
                </button>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <h3 className="mb-2 text-lg font-bold">{t.week}</h3>
          <SalesChart days={data.week} />
        </Card>

        {master && <Team version={version} onChanged={onChanged} />}
        {master && (
          <Card>
            <h3 className="mb-2 text-lg font-bold">{d.happening}</h3>
            <ErrorNote message={activity.error} />
            <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto" tabIndex={0} aria-label={d.happening}>
              {activity.data?.map((entry) => (
                <li key={entry.id} data-action={entry.action} className="py-2">
                  <p className="font-medium">{activityText(t, entry)}</p>
                  <p className="text-sm text-slate-600">{entry.user_name} · {when(entry.created_at, languageInfo(lang).locale)}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      <div className="lg:max-w-md"><ExcelButton /></div>
    </div>
  );
}
