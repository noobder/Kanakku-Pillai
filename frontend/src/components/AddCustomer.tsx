import { UserPlus, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import PhoneCheck, { useOtpRequired } from "./PhoneCheck";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { isChecked } from "../lib/otp";
import { useData } from "../lib/useData";

const FIELD = "min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 outline-none focus:border-brand";

export default function AddCustomer({ onAdded, startOpen = false }: { onAdded: () => void; startOpen?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(startOpen);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [added, setAdded] = useState<string>();
  const required = useOtpRequired();
  const people = useData(() => (open ? api.customers() : Promise.resolve([])), [open]);
  // The same person with an account but no number: the number belongs on that account, not on a second one.
  const numberless = people.data?.find((c) => !c.phone && name.trim() && c.name.trim().toLowerCase() === name.trim().toLowerCase());

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const customer = await api.addCustomer({ name, phone });
      setAdded(t.customerAdded(customer.name));
      setName("");
      setPhone("");
      setOpen(false);
      onAdded();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setError(undefined);
          setAdded(undefined);
        }}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand px-3 font-bold text-white"
      >
        {open ? <X className="size-5" /> : <UserPlus className="size-5" />}
        {open ? t.cancel : t.addCustomer}
      </button>

      {open && (
        <form onSubmit={save} className="mt-2 space-y-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t.customerName} aria-label={t.customerName} maxLength={60} autoFocus required className={FIELD} />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={t.customerPhone} aria-label={t.customerPhone} type="tel" inputMode="tel" maxLength={25} required className={FIELD} />
          <PhoneCheck phone={phone} />
          {numberless && <p role="status" data-testid="numberless" className="rounded-xl bg-amber-50 p-2 text-sm font-semibold text-amber-900">{t.cust.dupHint(numberless.name)}</p>}
          <p className="text-sm text-amber-800">{t.addCheck}</p>
          {error && <p role="alert" className="font-medium text-red-700">{error}</p>}
          <button type="submit" disabled={busy || !name.trim() || !phone.trim() || (required && !isChecked(phone))} className="min-h-12 w-full rounded-xl bg-green-700 font-bold text-white disabled:opacity-50">
            {t.saveCustomer}
          </button>
        </form>
      )}
      {added && <p role="status" className="mt-2 rounded-xl bg-green-50 p-3 font-medium text-green-800">{added}</p>}
    </div>
  );
}
