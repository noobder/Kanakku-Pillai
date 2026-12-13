import { Trash2 } from "lucide-react";
import { billTotal, type BillLine } from "../lib/bill";
import { unitName } from "../lib/commands";
import { inr, num } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { localName } from "../lib/names";

interface Props {
  bill: BillLine[];
  onRemove: (line: BillLine) => void;
  onAction: (op: "pay" | "account" | "clear") => void;
}

export default function BillCard({ bill, onRemove, onAction }: Props) {
  const { t } = useI18n();
  const b = t.bill;
  return (
    <section data-testid="bill" aria-label={b.title} className="rise rounded-2xl border-2 border-brand bg-white p-4">
      <h3 className="mb-1 text-lg font-bold">{b.title}</h3>
      <ul className="divide-y divide-slate-100">
        {bill.map((line) => (
          <li key={line.item_id} className="rise flex items-center gap-3">
            <span className="min-w-0 flex-1 font-semibold">{localName(line.name)}<span className="ml-2 text-sm font-normal text-slate-600">{num(line.qty)} {unitName(t, line.unit)} × {inr(line.price)}</span></span>
            <b>{inr(line.qty * line.price)}</b>
            <button type="button" onClick={() => onRemove(line)} aria-label={`${b.remove}: ${line.name}`} className="flex size-11 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100">
              <Trash2 className="size-5" />
            </button>
          </li>
        ))}
      </ul>
      <p className="flex justify-between border-t border-slate-200 pt-2 text-2xl font-extrabold"><span>{b.total}</span><span>{inr(billTotal(bill))}</span></p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => onAction("pay")} className="min-h-12 flex-1 rounded-xl bg-brand px-3 font-bold text-white">{b.paying}</button>
        <button type="button" onClick={() => onAction("account")} className="min-h-12 flex-1 rounded-xl border-2 border-brand px-3 font-bold text-brand-dark">{b.account}</button>
        <button type="button" onClick={() => onAction("clear")} className="min-h-12 rounded-xl border-2 border-slate-300 px-3 font-bold">{b.clear}</button>
      </div>
    </section>
  );
}
