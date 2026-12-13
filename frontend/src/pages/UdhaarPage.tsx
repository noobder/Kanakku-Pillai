import { ArrowLeft, BellRing, ChevronRight, MessageCircle, Settings2 } from "lucide-react";
import { useState } from "react";
import AddCustomer from "../components/AddCustomer";
import EditCustomer from "../components/EditCustomer";
import { useIsAdmin } from "../lib/role";
import ExcelButton from "../components/ExcelButton";
import { Card, ErrorNote, Loading, SectionTitle } from "../components/ui";
import { api, type Customer, type MessageResult, type OnlineOrder, type Reminders } from "../lib/api";
import { inr, when } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";
import { localName } from "../lib/names";

function Balance({ value }: { value: number }) {
  const { t } = useI18n();
  return (
    <span className={`text-xl font-extrabold ${value > 0 ? "text-red-600" : "text-green-700"}`}>
      {inr(Math.abs(value))}
      {value < 0 && <span className="ml-1 text-sm">{t.advanceWord}</span>}
    </span>
  );
}

/** The server writes the message and sends it by SMS by itself if an SMS service is set up; otherwise the messages app opens ready to send. */
function SendMessage({ customer }: { customer: Customer }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<MessageResult>();
  const [problem, setProblem] = useState<string>();
  async function send() {
    setBusy(true);
    setProblem(undefined);
    try {
      const done = await api.message(customer.id);
      setResult(done);
      if (!done.sent) window.open(done.link, "_blank", "noopener");
    } catch (reason) {
      setProblem((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      <button type="button" onClick={() => void send()} disabled={busy}
        className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-green-700 px-4 py-3 text-lg font-bold text-white transition active:scale-[0.98] active:bg-green-800 disabled:opacity-70">
        <MessageCircle className="size-6 shrink-0" /> {busy ? t.msg.sending : t.sendReminder}
      </button>
      {result && (
        <p role="status" className="pop-in rounded-xl bg-green-50 p-3 text-sm font-medium text-green-800">
          {result.sent ? t.msg.sent(customer.name) : t.msg.ready(customer.name)}
          {!result.sent && <> <a href={result.link} target="_blank" rel="noreferrer" className="font-bold underline">{t.msg.open}</a></>}
        </p>
      )}
      <ErrorNote message={problem} />
    </div>
  );
}

function TheirOnlineOrders({ customerId, version }: { customerId: number; version: number }) {
  const { t } = useI18n();
  const { data } = useData(() => api.onlineOrders(customerId), [customerId, version]);
  if (!data?.length) return null;
  const state = (o: OnlineOrder) =>
    o.status === "cancelled" ? t.online.cancelled
      : o.status === "completed" ? (o.pay_mode ? t.online.paid[o.pay_mode] : t.online.columns.done)
        : `${t.online.columns[o.status]}${o.paid && o.pay_mode ? ` · ${t.online.paid[o.pay_mode]}` : o.pay_choice === "cash" ? ` · ${t.online.choice.cash}` : ""}`;
  return (
    <div className="mt-3" data-testid="customer-online-orders">
      <SectionTitle>{t.online.title}</SectionTitle>
      <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white px-4">
        {data.map((o) => (
          <li key={o.id} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="font-semibold">#{o.id} · {o.lines.map((l) => `${l.name} ${l.qty}`).join(", ")}</p>
              <p className="text-sm text-slate-600">{state(o)}</p>
            </div>
            <p className="shrink-0 font-bold">{inr(o.total)}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function History({ customer, version, onBack, onChanged }: { customer: Customer; version: number; onBack: () => void; onChanged: () => void }) {
  const { lang, t } = useI18n();
  const isAdmin = useIsAdmin();
  const { data, error } = useData(() => api.transactions(customer.id), [customer.id, version]);
  return (
    <div>
      <button onClick={onBack} className="mb-3 flex min-h-11 items-center gap-1 font-semibold text-brand-dark">
        <ArrowLeft /> {t.allAccounts}
      </button>
      <div className="lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start lg:gap-6">
      <div>
      <Card>
        <p className="text-2xl font-bold">{localName(customer.name)}</p>
        <p className="mb-3">
          {t.pending} <Balance value={customer.balance} />
        </p>
        {customer.phone && <SendMessage customer={customer} />}
        {isAdmin && <EditCustomer key={`${customer.name}|${customer.phone}`} customer={customer} onSaved={onChanged} />}
      </Card>
      <div className="mt-3">
        <ExcelButton customerId={customer.id} />
      </div>
      <TheirOnlineOrders customerId={customer.id} version={version} />
      </div>
      <div>

      <SectionTitle>{t.history}</SectionTitle>
      <ErrorNote message={error} />
      {!data && !error && <Loading />}
      <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white px-4">
        {data?.map((txn) => (
          <li key={txn.id} className="flex items-center justify-between gap-3 py-3">
            <div>
              <p className="font-semibold">
                {txn.type === "udhaar" ? t.udhaar : txn.mode === "discount" ? t.discount.word : t.paymentRow(txn.mode === "upi" ? t.upi : t.cash)}
              </p>
              <p className="text-sm text-slate-600">
                {when(txn.created_at, languageInfo(lang).locale)}
                {txn.note && ` · ${txn.note}`}
              </p>
            </div>
            <p className={`shrink-0 text-lg font-bold ${txn.type === "udhaar" ? "text-red-600" : "text-green-700"}`}>
              {txn.type === "udhaar" ? "+" : "−"}
              {inr(txn.amount)}
            </p>
          </li>
        ))}
      </ul>
      </div>
      </div>
    </div>
  );
}

function RemindersPanel({ version, onChanged }: { version: number; onChanged: () => void }) {
  const { t, lang } = useI18n();
  const [tick, setTick] = useState(0);
  const { data, error } = useData(api.reminders, [version, tick]);
  const [form, setForm] = useState<Pick<Reminders, "remind_amount" | "remind_days" | "remind_gap" | "remind_auto">>();
  const [note, setNote] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [links, setLinks] = useState<{ name: string; url?: string; problem: string | null }[]>([]);
  const [busy, setBusy] = useState(false);
  const [showLimits, setShowLimits] = useState(false);
  const values = form ?? (data && { remind_amount: data.remind_amount, remind_days: data.remind_days, remind_gap: data.remind_gap, remind_auto: data.remind_auto });

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!values) return;
    setProblem(undefined);
    try {
      await api.saveReminders(values);
      setNote(t.remind.saved);
      setForm(undefined);
      setTick((n) => n + 1);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  async function send() {
    if (!data) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const { results } = await api.sendReminders(data.due.map((d) => d.customer_id));
      const sent = results.filter((r) => r.sent).length;
      setNote(sent ? t.remind.sent(sent) : undefined);
      setLinks(results.filter((r) => !r.sent).map((r) => ({ name: r.name, url: r.link, problem: r.problem })));
      setTick((n) => n + 1);
      onChanged();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const field = "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-lg";
  return (
    <div className="mb-3 lg:max-w-3xl" data-testid="reminders"><Card>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-2 text-lg font-bold"><BellRing size={20} className="text-amber-600" />{t.remind.title}</p>
          <p className="text-sm text-slate-600">{t.remind.sub}</p>
        </div>
        <button type="button" onClick={() => setShowLimits((v) => !v)} aria-label={t.remind.save} title={t.remind.save} aria-expanded={showLimits}
          className="shrink-0 rounded-xl border border-slate-300 p-2 text-slate-700"><Settings2 size={20} /></button>
      </div>
      <ErrorNote message={error || problem} />
      {showLimits && values && (
        <form onSubmit={save} className="mt-3 grid gap-2 sm:grid-cols-3" data-testid="reminder-limits">
          <label className="text-sm font-medium">{t.remind.amount}
            <input type="number" min={1} className={field} value={values.remind_amount} onChange={(e) => setForm({ ...values, remind_amount: Number(e.target.value) })} />
          </label>
          <label className="text-sm font-medium">{t.remind.days}
            <input type="number" min={1} className={field} value={values.remind_days} onChange={(e) => setForm({ ...values, remind_days: Number(e.target.value) })} />
          </label>
          <label className="text-sm font-medium">{t.remind.gap}
            <input type="number" min={1} className={field} value={values.remind_gap} onChange={(e) => setForm({ ...values, remind_gap: Number(e.target.value) })} />
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-3">
            <input type="checkbox" className="h-5 w-5" checked={values.remind_auto} disabled={!data?.sms_auto}
              onChange={(e) => setForm({ ...values, remind_auto: e.target.checked })} />
            {t.remind.auto}
          </label>
          {!data?.sms_auto && <p className="text-xs text-slate-500 sm:col-span-3">{t.remind.autoOff}</p>}
          <button className="rounded-xl bg-brand px-4 py-2 font-semibold text-white sm:col-span-3">{t.remind.save}</button>
        </form>
      )}
      {note && <p className="mt-2 text-sm font-medium text-green-700" role="status">{note}</p>}
      {data && (data.due.length === 0 ? (
        <p className="mt-3 text-slate-600">{t.remind.none}</p>
      ) : (
        <div className="mt-3">
          <p className="font-semibold">{t.remind.due(data.due.length)}</p>
          <ul className="mt-1 divide-y divide-slate-100">
            {data.due.map((d) => (
              <li key={d.customer_id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{localName(d.name)}</span>
                  <span className="block text-xs text-slate-500">
                    {t.remind.why[d.why]} · {t.remind.daysSince(d.days)}{d.last_reminded ? ` · ${t.remind.last(when(d.last_reminded, languageInfo(lang).locale))}` : ""}
                  </span>
                </span>
                <Balance value={d.balance} />
              </li>
            ))}
          </ul>
          <button type="button" onClick={send} disabled={busy} data-testid="send-reminders"
            className="mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-green-700 px-4 font-semibold text-white disabled:opacity-60">
            <MessageCircle size={20} />{t.remind.sendAll}
          </button>
        </div>
      ))}
      {links.length > 0 && (
        <ul className="mt-2 space-y-1">
          {links.map((l) => (
            <li key={l.name}>
              {l.url ? (
                <a href={l.url} target="_blank" rel="noreferrer" className="text-green-700 underline">{t.remind.open(localName(l.name))}</a>
              ) : (
                <span className="text-sm text-slate-600">{t.remind.noPhone(localName(l.name))}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card></div>
  );
}

export default function UdhaarPage({ version, onChanged, adding }: { version: number; onChanged: () => void; adding?: boolean }) {
  const { t } = useI18n();
  const [openId, setOpenId] = useState<number>();
  const { data, error } = useData(api.customers, [version]);
  const open = data?.find((c) => c.id === openId);
  const isAdmin = useIsAdmin();

  if (open) return <History customer={open} version={version} onBack={() => setOpenId(undefined)} onChanged={onChanged} />;

  return (
    <div>
      <ErrorNote message={error} />
      {!data && !error && <Loading />}
      {data && (
        <Card className="mb-3 !border-red-100 bg-red-50">
          <p className="font-medium text-red-700">{t.totalPending}</p>
          <p className="text-3xl font-extrabold text-red-700">{inr(data.reduce((sum, c) => sum + Math.max(0, c.balance), 0))}</p>
        </Card>
      )}
      {data && isAdmin && <RemindersPanel version={version} onChanged={onChanged} />}
      {data && (
        <div className="mb-3 grid grid-cols-1 items-start gap-2 [overflow-wrap:anywhere] md:grid-cols-2 lg:max-w-3xl">
          <AddCustomer onAdded={onChanged} startOpen={adding} />
          <ExcelButton />
        </div>
      )}
      <div className="grid gap-2 md:grid-cols-2 lg:gap-3 xl:grid-cols-3">
        {data?.map((customer) => (
          <button
            key={customer.id}
            onClick={() => setOpenId(customer.id)}
            className="flex min-h-16 w-full items-center justify-between gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-left shadow-sm active:bg-brand-soft"
          >
            <span className="text-lg font-semibold">{localName(customer.name)}</span>
            <span className="flex items-center gap-1">
              <Balance value={customer.balance} />
              <ChevronRight className="text-slate-400" />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
