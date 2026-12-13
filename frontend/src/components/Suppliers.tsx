import { BookOpen, Pencil, Phone, UserPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Card, ErrorNote, Loading } from "./ui";
import { api, type Supplier } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";
import { inr } from "../lib/format";
import VendorAccount from "./VendorAccount";

const FIELD = "min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 outline-none focus:border-brand";

function SupplierForm({ supplier, suppliers, onDone, onCancel }: { supplier?: Supplier; suppliers: Supplier[]; onDone: () => void; onCancel: () => void }) {
  const { t } = useI18n();
  const r = t.restock;
  const [values, setValues] = useState({ name: supplier?.name ?? "", phone: supplier?.phone ?? "", upi_id: supplier?.upi_id ?? "" });
  const [error, setError] = useState<string>();
  const { data: items } = useData(api.items, []);
  const own = new Set(supplier?.item_ids ?? []);
  const [picked, setPicked] = useState<number[]>(supplier?.item_ids ?? []);
  const from = (id: number) => suppliers.find((s) => s.id === id)?.name;

  async function save(event: FormEvent) {
    event.preventDefault();
    try {
      await api.saveSupplier({ ...values, item_ids: picked }, supplier?.id);
      onDone();
    } catch (reason) {
      setError((reason as Error).message);
    }
  }

  return (
    <form onSubmit={save} className="space-y-2 rounded-2xl border-2 border-brand bg-white p-3">
      <input required maxLength={60} value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} placeholder={r.salesName} aria-label={r.salesName} className={FIELD} />
      <input type="tel" maxLength={25} value={values.phone} onChange={(e) => setValues({ ...values, phone: e.target.value })} placeholder={r.salesPhone} aria-label={r.salesPhone} className={FIELD} />
      <input maxLength={80} value={values.upi_id} onChange={(e) => setValues({ ...values, upi_id: e.target.value })} placeholder={r.salesUpi} aria-label={r.salesUpi} autoCapitalize="none" className={FIELD} />
      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-slate-700">{r.supplies}</legend>
        {!items && <Loading />}
        <div className="max-h-52 space-y-0.5 overflow-y-auto rounded-xl border border-slate-200 p-1">
          {items?.map((item) => (
            <label key={item.id} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-slate-50">
              <input type="checkbox" className="size-5 accent-brand" checked={picked.includes(item.id)} disabled={own.has(item.id)}
                onChange={(e) => setPicked(e.target.checked ? [...picked, item.id] : picked.filter((id) => id !== item.id))} />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              {!own.has(item.id) && from(item.distributor_id) && <span className="shrink-0 text-xs text-slate-500">{r.nowWith(from(item.distributor_id)!)}</span>}
            </label>
          ))}
        </div>
      </fieldset>
      <ErrorNote message={error} />
      <div className="grid grid-cols-2 gap-2">
        <button type="submit" className="min-h-12 rounded-xl bg-green-700 font-bold text-white">{t.products.save}</button>
        <button type="button" onClick={onCancel} className="min-h-12 rounded-xl border-2 border-slate-300 font-bold">{t.cancel}</button>
      </div>
    </form>
  );
}

/** The salespeople the shop buys from: different people for different products. */
export default function Suppliers({ version, onChanged }: { version: number; onChanged: () => void }) {
  const { t } = useI18n();
  const r = t.restock;
  const { data, error } = useData(api.suppliers, [version]);
  const [editing, setEditing] = useState<Supplier | "new">();
  const [opened, setOpened] = useState<number>();
  const done = () => {
    setEditing(undefined);
    onChanged();
  };

  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{r.salespeople}</h2>
        <button onClick={() => setEditing("new")} className="flex min-h-11 items-center gap-2 rounded-xl border-2 border-brand bg-white px-3 font-bold text-brand-dark">
          <UserPlus className="size-5" /> {r.addSales}
        </button>
      </div>
      <p className="text-sm text-slate-600">{r.salesHint}</p>
      {editing === "new" && <SupplierForm suppliers={data ?? []} onDone={done} onCancel={() => setEditing(undefined)} />}
      <ErrorNote message={error} />
      {!data && !error && <Loading />}
      <div className="grid gap-2 md:grid-cols-3 lg:gap-3">
        {data?.map((s) =>
          editing !== "new" && editing?.id === s.id ? (
            <SupplierForm key={s.id} supplier={s} suppliers={data ?? []} onDone={done} onCancel={() => setEditing(undefined)} />
          ) : (
            <div key={s.id} data-supplier={s.name}>
            <Card className="h-full">
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 break-words text-lg font-bold">{s.name}</p>
                <button onClick={() => setEditing(s)} aria-label={`${t.products.edit}: ${s.name}`} className="flex size-11 shrink-0 items-center justify-center rounded-xl hover:bg-slate-100">
                  <Pencil className="size-5" />
                </button>
              </div>
              {s.phone && (
                <a href={`tel:+${s.phone}`} className="inline-flex min-h-9 items-center gap-2 font-medium text-brand-dark">
                  <Phone className="size-4" /> +{s.phone}
                </a>
              )}
              {s.upi_id && <p className="break-all text-sm font-medium">UPI: {s.upi_id}</p>}
              <p className="text-sm text-slate-600">{s.items.join(", ") || r.noItems}</p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <span data-testid="vendor-owed" className={`rounded-full px-3 py-1 text-sm font-bold ${s.owed > 0 ? "bg-red-50 text-red-700" : "bg-green-50 text-green-800"}`}>
                  {s.owed > 0 ? t.vendor.owes(inr(s.owed)) : t.vendor.clear}
                </span>
                <button type="button" onClick={() => setOpened(opened === s.id ? undefined : s.id)} aria-expanded={opened === s.id}
                  className="flex min-h-10 items-center gap-1.5 rounded-xl border-2 border-slate-300 bg-white px-3 text-sm font-bold">
                  <BookOpen className="size-4" /> {opened === s.id ? t.vendor.hide : t.vendor.account}
                </button>
              </div>
              {opened === s.id && <VendorAccount supplier={s} onChanged={onChanged} />}
            </Card>
            </div>
          ),
        )}
      </div>
    </section>
  );
}
