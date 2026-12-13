// The shop's account with one vendor: goods bought (owed until paid), payments made, and the products bought from
// them with the last rate. Entries are never changed or removed; what is owed is worked out from them.
import { IndianRupee, PackagePlus, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ErrorNote, Loading } from "./ui";
import { api, type Supplier } from "../lib/api";
import { inr, num, when } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";
import { unitName } from "../lib/commands";
import { localName } from "../lib/names";

const FIELD = "min-h-11 w-full rounded-xl border border-slate-300 bg-white px-2 outline-none focus:border-brand";
type Line = { item_id: string; name: string; qty: string; rate: string };
const EMPTY: Line = { item_id: "", name: "", qty: "", rate: "" };

export default function VendorAccount({ supplier, onChanged }: { supplier: Supplier; onChanged: () => void }) {
  const { lang, t } = useI18n();
  const v = t.vendor;
  const [reload, setReload] = useState(0);
  const account = useData(() => api.vendorAccount(supplier.id), [supplier.id, reload]);
  const { data: items } = useData(api.items, []);
  const [form, setForm] = useState<"bill" | "pay">();
  const [lines, setLines] = useState<Line[]>([{ ...EMPTY }]);
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<"cash" | "upi" | "bank">("cash");
  const [note, setNote] = useState("");
  const [addStock, setAddStock] = useState(true);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const linesTotal = lines.reduce((sum, l) => sum + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0);

  function reset() {
    setForm(undefined);
    setLines([{ ...EMPTY }]);
    setAmount("");
    setNote("");
    setProblem(undefined);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    try {
      if (form === "pay") await api.payVendor(supplier.id, { amount: Number(amount), mode, note });
      else {
        const filled = lines.filter((l) => Number(l.qty) > 0 && (l.item_id || l.name.trim()));
        await api.addVendorBill(supplier.id, {
          lines: filled.map((l) => {
            const item = items?.find((i) => String(i.id) === l.item_id);
            return { ...(item ? { item_id: item.id, unit: item.unit } : { name: l.name.trim() }), qty: Number(l.qty), ...(Number(l.rate) > 0 ? { rate: Number(l.rate) } : {}) };
          }),
          ...(Number(amount) > 0 ? { amount: Number(amount) } : {}),
          add_stock: addStock,
          note,
        });
      }
      reset();
      setReload((n) => n + 1);
      onChanged();
    } catch (reason) {
      setProblem((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const data = account.data;
  const set = (i: number, change: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...change } : l)));

  return (
    <div data-testid="vendor-account" className="mt-3 space-y-3 border-t border-slate-200 pt-3">
      <ErrorNote message={account.error} />
      {!data && !account.error && <Loading />}
      {data && (
        <dl className="grid grid-cols-3 gap-2 text-center">
          {([[v.bought, data.bought], [v.paid, data.paid], [v.owed, data.owed]] as const).map(([label, value]) => (
            <div key={label} className="rounded-xl bg-slate-50 p-2">
              <dt className="text-xs font-semibold text-slate-600">{label}</dt>
              <dd className={`font-extrabold tabular-nums ${label === v.owed && value > 0 ? "text-red-600" : ""}`}>{inr(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {!form && (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setForm("bill")} className="flex min-h-11 items-center justify-center gap-2 rounded-xl border-2 border-brand bg-white font-bold text-brand-dark">
            <PackagePlus className="size-5" /> {v.addBill}
          </button>
          <button type="button" onClick={() => setForm("pay")} disabled={!data || data.owed <= 0} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-green-700 font-bold text-white disabled:opacity-50">
            <IndianRupee className="size-5" /> {v.pay}
          </button>
        </div>
      )}
      {form && (
        <form onSubmit={save} className="space-y-2 rounded-xl border-2 border-brand p-2">
          {form === "bill" && (
            <>
              {lines.map((line, i) => (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_4.5rem_5rem_2.5rem] items-center gap-1">
                  {line.item_id === "other" ? (
                    <input value={line.name} onChange={(e) => set(i, { name: e.target.value })} placeholder={v.otherName} aria-label={v.otherName} maxLength={60} className={FIELD} />
                  ) : (
                    <select value={line.item_id} onChange={(e) => set(i, { item_id: e.target.value })} aria-label={v.product} className={FIELD}>
                      <option value="">{v.product}</option>
                      {items?.map((item) => <option key={item.id} value={item.id}>{localName(item.name)} ({unitName(t, item.unit)})</option>)}
                      <option value="other">{v.other}</option>
                    </select>
                  )}
                  <input value={line.qty} onChange={(e) => set(i, { qty: e.target.value })} inputMode="decimal" placeholder={v.qty} aria-label={v.qty} className={FIELD} />
                  <input value={line.rate} onChange={(e) => set(i, { rate: e.target.value })} inputMode="decimal" placeholder={v.rate} aria-label={v.rate} className={FIELD} />
                  <button type="button" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [{ ...EMPTY }])} className="flex size-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
                    <Trash2 className="size-4" /><span className="sr-only">{t.cancel}</span>
                  </button>
                </div>
              ))}
              <button type="button" onClick={() => setLines([...lines, { ...EMPTY }])} className="flex items-center gap-1 text-sm font-semibold text-brand-dark">
                <Plus className="size-4" /> {v.addLine}
              </button>
              {linesTotal > 0 && <p className="text-sm font-semibold">{v.total(inr(linesTotal))}</p>}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={addStock} onChange={(e) => setAddStock(e.target.checked)} className="size-5 accent-brand" /> {v.addStock}
              </label>
            </>
          )}
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder={form === "bill" && linesTotal > 0 ? v.total(inr(linesTotal)) : v.amount} aria-label={v.amount}
            required={form === "pay" || linesTotal <= 0} className={FIELD} />
          {form === "pay" && (
            <div className="grid grid-cols-3 gap-1">
              {(["cash", "upi", "bank"] as const).map((m) => (
                <button key={m} type="button" onClick={() => setMode(m)} aria-pressed={mode === m}
                  className={`min-h-10 rounded-xl border-2 font-bold ${mode === m ? "border-brand text-brand-dark" : "border-slate-200 text-slate-600"}`}>{v.modes[m]}</button>
              ))}
            </div>
          )}
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={v.note} aria-label={v.note} maxLength={200} className={FIELD} />
          <ErrorNote message={problem} />
          <div className="grid grid-cols-2 gap-2">
            <button type="submit" disabled={busy} className="min-h-11 rounded-xl bg-green-700 font-bold text-white disabled:opacity-50">{v.save}</button>
            <button type="button" onClick={reset} className="min-h-11 rounded-xl border-2 border-slate-300 font-bold">{t.cancel}</button>
          </div>
        </form>
      )}
      {data && (
        <>
          <div>
            <p className="mb-1 text-sm font-bold text-slate-700">{v.products}</p>
            {!data.products.length && <p className="text-sm text-slate-600">{v.noProducts}</p>}
            <ul className="space-y-0.5 text-sm">
              {data.products.slice(0, 8).map((p) => (
                <li key={p.name} className="flex justify-between gap-2">
                  <span className="min-w-0 truncate">{localName(p.name)} · {num(p.qty)} {unitName(t, p.unit)}</span>
                  <span className="shrink-0 tabular-nums text-slate-700">{p.rupees ? inr(p.rupees) : ""}{p.last_rate ? ` (${v.lastRate(inr(p.last_rate))})` : ""}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="mb-1 text-sm font-bold text-slate-700">{v.entries}</p>
            {!data.entries.length && <p className="text-sm text-slate-600">{v.noEntries}</p>}
            <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
              {data.entries.map((e) => (
                <li key={e.id} className="flex justify-between gap-2">
                  <span className="min-w-0">
                    <span className="font-semibold">{e.type === "bill" ? v.bill : `${v.payment}${e.mode ? ` (${v.modes[e.mode] ?? e.mode})` : ""}`}</span>
                    <span className="text-slate-600"> · {when(e.created_at, languageInfo(lang).locale)}{e.note ? ` · ${e.note}` : ""}</span>
                  </span>
                  <span className={`shrink-0 font-bold tabular-nums ${e.type === "bill" ? "text-red-600" : "text-green-700"}`}>{e.type === "bill" ? "+" : "−"}{inr(e.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
