import { ArrowLeft, ChevronRight, MessageCircle } from "lucide-react";
import { useState } from "react";
import AddCustomer from "../components/AddCustomer";
import EditCustomer from "../components/EditCustomer";
import { useIsAdmin } from "../lib/role";
import ExcelButton from "../components/ExcelButton";
import { Card, ErrorNote, Loading, SectionTitle } from "../components/ui";
import { api, type Customer, type MessageResult } from "../lib/api";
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

/** The server writes the message and sends it by itself if WhatsApp Business is set up; otherwise WhatsApp opens ready to send. */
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
      if (!done.sent) window.open(done.whatsapp_url, "_blank", "noopener");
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
          {!result.sent && <> <a href={result.whatsapp_url} target="_blank" rel="noreferrer" className="font-bold underline">{t.msg.open}</a></>}
        </p>
      )}
      <ErrorNote message={problem} />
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

export default function UdhaarPage({ version, onChanged, adding }: { version: number; onChanged: () => void; adding?: boolean }) {
  const { t } = useI18n();
  const [openId, setOpenId] = useState<number>();
  const { data, error } = useData(api.customers, [version]);
  const open = data?.find((c) => c.id === openId);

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
