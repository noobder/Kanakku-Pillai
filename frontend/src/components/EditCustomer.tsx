// Changing a customer's name or number. The number that will be on file is checked with a code first; the old
// details stay on file (the backend keeps every edit and the customer record can only change to match it).
import { History, Pencil, Phone, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import PhoneCheck, { phoneReady, useOtpRequired } from "./PhoneCheck";
import { api, type Customer } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { isChecked, numberKey } from "../lib/otp";
import { useData } from "../lib/useData";

const FIELD = "min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-lg outline-none focus:border-brand";

export default function EditCustomer({ customer, onSaved }: { customer: Customer; onSaved: () => void }) {
  const { t } = useI18n();
  const c = t.cust;
  const [open, setOpenState] = useState(false);
  const setOpen = (next: boolean) => {
    if (next) {
      setName(customer.name);
      setPhone(customer.phone ? `+${customer.phone}` : "");
      setProblem(undefined);
    }
    setOpenState(next);
  };
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone ? `+${customer.phone}` : "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState<string>();
  const required = useOtpRequired();
  const edits = useData(() => api.customerEdits(customer.id), [customer.id, done]);
  const changed = name.trim() !== customer.name || numberKey(phone) !== numberKey(customer.phone);
  const ready = changed && name.trim() && phoneReady(phone) && (!required || isChecked(phone));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const saved = await api.editCustomer(customer.id, { name: name.trim(), phone });
      setDone(c.saved(saved.name));
      setOpen(false);
      onSaved();
    } catch (reason) {
      setProblem((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      {!open ? (
        <div className="space-y-2">
          <p data-testid="customer-phone" className="flex items-center gap-1.5 text-slate-700">
            <Phone className="size-4" />
            {customer.phone ? <span>{c.mobile}: <span className="font-semibold tabular-nums">+{customer.phone}</span></span> : <span className="font-semibold text-amber-700">{c.noNumber}</span>}
          </p>
          <button type="button" onClick={() => { setOpen(true); setDone(undefined); }}
            className={`flex min-h-11 items-center gap-2 rounded-xl border-2 px-3 font-bold ${customer.phone ? "border-slate-300 bg-white text-slate-800" : "border-green-700 bg-green-700 text-white"}`}>
            {customer.phone ? <><Pencil className="size-4" /> {c.edit}</> : <><Phone className="size-4" /> {c.addNumber}</>}
          </button>
        </div>
      ) : (
        <form onSubmit={save} className="space-y-2 rounded-2xl border-2 border-brand bg-white p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-bold">{c.title(customer.name)}</p>
            <button type="button" onClick={() => setOpen(false)} className="flex size-10 items-center justify-center rounded-lg hover:bg-slate-100">
              <X className="size-5" /><span className="sr-only">{t.cancel}</span>
            </button>
          </div>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-slate-700">{c.name}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required className={FIELD} />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-slate-700">{c.phone}</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" maxLength={25} required className={FIELD} />
          </label>
          {changed && <PhoneCheck phone={phone} />}
          <p className="text-xs text-slate-600">{c.hint}</p>
          {problem && <p role="alert" className="font-medium text-red-700">{problem}</p>}
          <button type="submit" disabled={!ready || busy} className="min-h-12 w-full rounded-xl bg-green-700 font-bold text-white disabled:opacity-50">{c.save}</button>
        </form>
      )}
      {done && <p role="status" className="mt-2 rounded-xl bg-green-50 p-3 font-medium text-green-800">{done}</p>}
      {Boolean(edits.data?.length) && (
        <details className="mt-2 text-sm text-slate-700">
          <summary className="flex cursor-pointer items-center gap-1 font-semibold"><History className="size-4" /> {c.earlier}</summary>
          <ul className="mt-1 space-y-1">
            {edits.data!.map((e, i) => (
              <li key={i}>{e.when.replace("T", " ")}: {e.old_name} {e.old_phone} → {e.name} {e.phone} <span className="text-slate-500">({e.by})</span></li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
