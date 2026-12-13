import { api } from "../lib/api";
import { inr, when } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";
import { localName } from "../lib/names";

/** The person being talked about: number, balance and latest entries. */
export default function CustomerScreen({ id, version }: { id: number; version: number }) {
  const { lang, t } = useI18n();
  const { data } = useData(async () => {
    const [people, entries] = await Promise.all([api.customers(), api.transactions(id)]);
    return { person: people.find((c) => c.id === id), entries: entries.slice(0, 5) };
  }, [id, version]);
  if (!data?.person) return null;
  return (
    <section data-testid="customer-screen" aria-label={t.dup.screen} className="rise mb-4 rounded-2xl border-2 border-brand p-4">
      <p className="text-lg font-bold">{localName(data.person.name)}</p>
      <p className="text-sm text-slate-600">{data.person.phone ? `+${data.person.phone}` : t.dup.noNumber}</p>
      <p className="mt-1 text-sm text-slate-600">{t.dup.owes}</p>
      <p className="text-3xl font-extrabold">{inr(data.person.balance)}</p>
      <ul className="mt-2 divide-y divide-slate-100 text-sm">
        {data.entries.map((entry) => (
          <li key={entry.id} className="flex justify-between gap-2 py-1.5">
            <span className="text-slate-600">{when(entry.created_at, languageInfo(lang).locale)} {entry.note}</span>
            <b className={entry.type === "udhaar" ? "text-red-600" : "text-green-700"}>{entry.type === "udhaar" ? "+" : "−"}{inr(entry.amount)}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}
