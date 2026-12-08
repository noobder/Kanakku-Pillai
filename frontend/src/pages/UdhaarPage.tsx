import { ArrowLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import AddCustomer from "../components/AddCustomer";
import ExcelButton from "../components/ExcelButton";
import { Card, ErrorNote, Loading, SectionTitle, WhatsAppLink } from "../components/ui";
import { api, type Customer } from "../lib/api";
import { inr, when, whatsappUrl } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";

function Balance({ value }: { value: number }) {
  const { t } = useI18n();
  return (
    <span className={`text-xl font-extrabold ${value > 0 ? "text-red-600" : "text-green-700"}`}>
      {inr(Math.abs(value))}
      {value < 0 && <span className="ml-1 text-sm">{t.advanceWord}</span>}
    </span>
  );
}

function History({ customer, version, onBack }: { customer: Customer; version: number; onBack: () => void }) {
  const { lang, t } = useI18n();
  const { data, error } = useData(() => api.transactions(customer.id), [customer.id, version]);
  return (
    <div>
      <button onClick={onBack} className="mb-3 flex min-h-11 items-center gap-1 font-semibold text-brand-dark">
        <ArrowLeft /> {t.allAccounts}
      </button>
      <div className="lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start lg:gap-6">
      <div>
      <Card>
        <p className="text-2xl font-bold">{customer.name}</p>
        <p className="mb-3">
          {t.pending} <Balance value={customer.balance} />
        </p>
        {customer.balance > 0 && (
          <WhatsAppLink href={whatsappUrl(customer.phone, t.reminder(customer.name, inr(customer.balance)))}>
            {t.sendReminder}
          </WhatsAppLink>
        )}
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
                {txn.type === "udhaar" ? t.udhaar : t.paymentRow(txn.mode === "upi" ? t.upi : t.cash)}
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

  if (open) return <History customer={open} version={version} onBack={() => setOpenId(undefined)} />;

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
            <span className="text-lg font-semibold">{customer.name}</span>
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
