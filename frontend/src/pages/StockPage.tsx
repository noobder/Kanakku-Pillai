import { Mic, PackagePlus, Pencil, Search, Upload } from "lucide-react";
import { useState } from "react";
import ProductForm from "../components/ProductForm";
import ProductUpload from "../components/ProductUpload";
import { Card, ErrorNote, Loading, WhatsAppLink } from "../components/ui";
import { api, type Item } from "../lib/api";
import { dateLabel, inr, num } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";
import { useIsAdmin } from "../lib/role";

type Panel = "add" | "upload" | Item | undefined;

interface Props {
  version: number;
  onChanged: () => void;
  open?: "add-product" | "upload";
  onVoice: () => void;
}

export default function StockPage({ version, onChanged, open, onVoice }: Props) {
  const { lang, t } = useI18n();
  const p = t.products;
  const isAdmin = useIsAdmin();
  const { data, error } = useData(api.items, [version]);
  const [panel, setPanel] = useState<Panel>(open === "add-product" ? "add" : open === "upload" ? "upload" : undefined);
  const [search, setSearch] = useState("");
  const [onlyLow, setOnlyLow] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [order, setOrder] = useState<{ url: string; supplier: string }>();
  const [problem, setProblem] = useState<string>();

  /** One tap: order the suggested amount from this product's supplier. */
  async function reorderNow(item: Item) {
    const amount = `${num(item.suggested_qty)} ${t.units[item.unit] ?? item.unit}`;
    if (!window.confirm(p.reorderAsk(amount, item.name))) return;
    setProblem(undefined);
    try {
      const [created] = await api.createOrders([{ item_id: item.id, qty: item.suggested_qty, unit: item.unit }]);
      setOrder({ url: created.whatsapp_url, supplier: created.distributor_name });
      onChanged();
    } catch (reason) {
      setProblem((reason as Error).message);
    }
  }

  if (!data) return error ? <ErrorNote message={error} /> : <Loading />;

  const words = search.trim().toLowerCase();
  const isLow = (item: Item) => item.low_stock || item.qty <= 0;
  const shown = data
    .filter((item) => (!onlyLow || isLow(item)) && (!words || [item.name, ...item.aliases].some((n) => n.toLowerCase().includes(words))))
    .sort((a, b) => Number(isLow(b)) - Number(isLow(a)) || a.name.localeCompare(b.name));
  const reorder = data.filter((item) => item.low_stock);

  function show(next: Panel) {
    setNotice(undefined);
    setPanel(next);
  }

  function done(message: string) {
    setPanel(undefined);
    setNotice(message);
    onChanged();
  }

  return (
    <div className="space-y-4">
      <ErrorNote message={problem ?? error} />
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-2xl font-extrabold">{p.title} <span className="text-base font-semibold text-slate-600">({data.length})</span></h2>
        <button onClick={() => show("add")} className="flex min-h-12 items-center gap-2 rounded-xl bg-brand px-4 font-bold text-white">
          <PackagePlus className="size-5" /> {p.add}
        </button>
        <button onClick={onVoice} className="flex min-h-12 items-center gap-2 rounded-xl border-2 border-brand bg-white px-4 font-bold text-brand-dark">
          <Mic className="size-5" /> {p.addByVoice}
        </button>
        {isAdmin && <button onClick={() => show("upload")} className="flex min-h-12 items-center gap-2 rounded-xl border-2 border-brand bg-white px-4 font-bold text-brand-dark">
          <Upload className="size-5" /> {p.upload}
        </button>}
      </div>

      {panel === "add" && <ProductForm onDone={() => done(p.saved)} onCancel={() => show(undefined)} />}
      {panel === "upload" && <ProductUpload onDone={done} onCancel={() => show(undefined)} />}
      {typeof panel === "object" && <ProductForm key={panel.id} item={panel} onDone={() => done(p.saved)} onCancel={() => show(undefined)} />}
      {notice && <p role="status" className="rounded-xl bg-green-50 p-3 font-medium text-green-800">{notice}</p>}
      {order && <WhatsAppLink href={order.url}>WhatsApp: {order.supplier}</WhatsAppLink>}
      <p className="rounded-xl bg-violet-50 p-3 text-sm font-medium text-violet-900">{p.voiceHint}</p>

      {isAdmin && reorder.length > 0 && (
        <Card className="!border-amber-200 bg-amber-50">
          <h3 className="mb-1 font-bold text-amber-900">{t.reorderTitle}</h3>
          <ul className="grid gap-x-10 gap-y-1 lg:grid-cols-3">
            {reorder.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3">
                <span className="font-semibold">{item.name}</span>
                <button onClick={() => void reorderNow(item)} className="min-h-11 rounded-xl border-2 border-amber-700 bg-white px-3 text-right text-sm font-bold text-amber-900">
                  {t.orderQty(`${num(item.suggested_qty)} ${t.units[item.unit] ?? item.unit}`)}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="flex flex-wrap gap-2">
        <label className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3">
          <Search className="size-5 shrink-0 text-slate-500" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={p.search} aria-label={p.search} className="min-w-0 flex-1 outline-none" />
        </label>
        <button aria-pressed={onlyLow} onClick={() => setOnlyLow(!onlyLow)} className={`min-h-12 rounded-xl border-2 px-4 font-bold ${onlyLow ? "border-red-600 bg-red-50 text-red-700" : "border-slate-300 bg-white text-slate-700"}`}>
          {t.lowStock}
        </button>
      </div>

      {data.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-lg">{p.none}</p>}
      <div className="grid gap-2 md:grid-cols-2 lg:gap-3 xl:grid-cols-3">
        {shown.map((item) => (
          <Card key={item.id}>
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 break-words text-lg font-semibold">{item.name}</p>
              <div className="flex shrink-0 items-center gap-1">
                {isLow(item) && <span className="rounded-full bg-red-600 px-3 py-1 text-xs font-bold text-white">{item.qty <= 0 ? p.outOfStock : t.lowStock}</span>}
                {isAdmin && <button onClick={() => { show(item); window.scrollTo(0, 0); }} aria-label={`${p.edit}: ${item.name}`} className="flex size-11 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100">
                  <Pencil className="size-5" />
                </button>}
              </div>
            </div>
            <div className="flex items-end justify-between gap-2">
              <p className="text-2xl font-extrabold">{num(item.qty)} <span className="text-base font-medium text-slate-600">{t.units[item.unit] ?? item.unit}</span></p>
              <p className="text-right text-sm text-slate-600">
                <b className="text-base text-slate-900">{inr(item.price)}</b> / {t.units[item.unit] ?? item.unit}
                {item.per_day > 0 && <><br />{t.perDay(num(item.per_day))}</>}
                {item.runs_out_on && <><br />{t.past.outOn(dateLabel(item.runs_out_on, languageInfo(lang).locale))}</>}
              </p>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
