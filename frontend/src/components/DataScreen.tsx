import CustomerScreen from "./CustomerScreen";
import type { Customer, Item } from "../lib/api";
import { dateLabel, inr, num } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";

/** The people and products named in these words (full name, or a first name of four letters or more). */
export function mentioned<T extends { name: string }>(list: T[], words: string): T[] {
  const said = ` ${words.toLowerCase().replace(/[^\p{L}\p{M}\p{N}-]+/gu, " ")} `;
  return list.filter(({ name }) => {
    const full = name.toLowerCase();
    const first = full.split(" ")[0];
    return said.includes(` ${full} `) || (first.length >= 4 && said.includes(` ${first} `));
  });
}

/** Live records of whatever is being talked about. */
export default function DataScreen({ customers, items, version }: { customers: Customer[]; items: Item[]; version: number }) {
  const { lang, t } = useI18n();
  const s = t.stage;
  return (
    <>
      {customers.slice(0, 2).map((c) => <CustomerScreen key={c.id} id={c.id} version={version} />)}
      {items.slice(0, 3).map((item) => (
        <section key={item.id} data-testid="product-screen" className="rise mb-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-lg font-bold">{item.name}</p>
          <dl className="mt-2 grid grid-cols-3 gap-2 text-sm text-slate-600">
            <div><dt>{s.inStock}</dt><dd className="text-xl font-extrabold text-slate-900">{num(item.qty)} <span className="text-sm font-medium">{t.units[item.unit] ?? item.unit}</span></dd></div>
            <div><dt>{s.price}</dt><dd className="text-xl font-extrabold text-slate-900">{inr(item.price)}</dd></div>
            <div><dt>{s.runsOut}</dt><dd className="text-xl font-extrabold text-slate-900">{item.runs_out_on ? dateLabel(item.runs_out_on, languageInfo(lang).locale) : "–"}</dd></div>
          </dl>
        </section>
      ))}
    </>
  );
}
