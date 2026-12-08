import { useState, type FormEvent } from "react";
import { ErrorNote } from "./ui";
import { api, type Item } from "../lib/api";
import { useI18n } from "../lib/i18n";

const FIELD = "min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 outline-none focus:border-brand";
const UNITS = ["piece", "packet", "kg", "g", "litre"];

/** Add a product, or edit one when `item` is given. */
export interface Spoken {
  name: string;
  price: string;
  qty: string;
  unit: string;
}

type Props = { item?: Item; spoken?: Spoken; onDone: () => void; onCancel: () => void };

export default function ProductForm({ item, spoken, onDone, onCancel }: Props) {
  const { t } = useI18n();
  const p = t.products;
  const [values, setValues] = useState({
    name: item?.name ?? spoken?.name ?? "",
    price: item ? String(item.price) : (spoken?.price ?? ""),
    qty: item ? String(item.qty) : (spoken?.qty ?? ""),
    unit: item?.unit ?? spoken?.unit ?? "piece",
    avg_daily_sales: item ? String(item.avg_daily_sales) : "",
    reorder_level: item ? String(item.reorder_level) : "",
    distributor: item?.distributor_name === "Not set" ? "" : (item?.distributor_name ?? ""),
    distributor_phone: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (key: keyof typeof values) => (e: { target: { value: string } }) => setValues({ ...values, [key]: e.target.value });

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      onDone();
    } catch (reason) {
      setError((reason as Error).message);
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const body = {
      name: values.name,
      price: Number(values.price),
      qty: Number(values.qty || 0),
      unit: values.unit,
      avg_daily_sales: Number(values.avg_daily_sales || 0),
      reorder_level: Number(values.reorder_level || 0),
      distributor: values.distributor,
      distributor_phone: values.distributor_phone,
    };
    void run(() => (item ? api.updateItem(item.id, body) : api.createItem(body)));
  }

  const field = (key: keyof typeof values, label: string, extra: object = {}) => (
    <label className="block text-sm font-semibold text-slate-700">
      {label}
      <input value={values[key]} onChange={set(key)} className={`${FIELD} mt-1 text-base font-normal text-slate-900`} {...extra} />
    </label>
  );
  const numeric = { type: "number", min: 0, step: "any", inputMode: "decimal" as const };

  return (
    <form onSubmit={save} className="space-y-3 rounded-2xl border-2 border-brand bg-white p-4 shadow-sm">
      <h3 className="text-lg font-bold">{item ? p.edit : p.add}</h3>
      <div className="grid gap-3 md:grid-cols-3">
        {field("name", p.name, { required: true, maxLength: 60 })}
        {field("price", p.price, { ...numeric, required: true, min: 0.01 })}
        {field("qty", p.stock, numeric)}
        <label className="block text-sm font-semibold text-slate-700">
          {p.unit}
          <select value={values.unit} onChange={set("unit")} className={`${FIELD} mt-1 text-base font-normal text-slate-900`}>
            {UNITS.map((unit) => <option key={unit} value={unit}>{t.units[unit] ?? unit}</option>)}
          </select>
        </label>
        {field("reorder_level", p.warnBelow, numeric)}
        {field("avg_daily_sales", p.perDay, numeric)}
        {field("distributor", p.supplier, { maxLength: 60 })}
        {field("distributor_phone", p.supplierPhone, { type: "tel", maxLength: 25 })}
      </div>
      <ErrorNote message={error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="min-h-12 flex-1 rounded-xl bg-green-700 px-4 font-bold text-white disabled:opacity-60">{p.save}</button>
        <button type="button" onClick={onCancel} className="min-h-12 rounded-xl border-2 border-slate-300 px-4 font-bold">{t.cancel}</button>
        {item && (
          <button type="button" disabled={busy} onClick={() => window.confirm(p.removeAsk(item.name)) && void run(() => api.updateItem(item.id, { active: false }))} className="min-h-12 rounded-xl border-2 border-red-700 px-4 font-bold text-red-700">
            {p.remove}
          </button>
        )}
      </div>
    </form>
  );
}
