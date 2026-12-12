// The shop's name and the owner's number: put at the end of every WhatsApp message so customers can call back.
import { CheckCircle2, MessageCircle } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type User } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";
import { Card, ErrorNote } from "./ui";

const FIELD = "min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-lg outline-none focus:border-brand disabled:opacity-70";

export default function ShopDetails({ user, version }: { user: User; version: number }) {
  const { t } = useI18n();
  const s = t.shop;
  const { data } = useData(api.shop, [version]);
  const [form, setForm] = useState({ shop_name: "", owner_name: "", owner_phone: "" });
  const [notice, setNotice] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const master = user.role === "master";
  const filled = useRef(false);
  useEffect(() => {
    if (!data || filled.current) return;
    filled.current = true;
    setForm({ shop_name: data.shop_name, owner_name: data.owner_name, owner_phone: data.owner_phone ? `+${data.owner_phone}` : "" });
  }, [data]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setNotice(undefined);
    setProblem(undefined);
    try {
      await api.saveShop(form);
      setNotice(s.saved);
    } catch (reason) {
      setProblem((reason as Error).message);
    }
  }

  const field = (key: keyof typeof form, label: string, type = "text") => (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-slate-700">{label}</span>
      <input type={type} value={form[key]} disabled={!master} maxLength={key === "owner_phone" ? 20 : 60}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={FIELD} />
    </label>
  );

  return (
    <Card className="mb-4">
      <p className="mb-3 text-lg font-bold">{s.title}</p>
      <form onSubmit={save} className="space-y-3">
        {field("shop_name", s.shopName)}
        {field("owner_name", s.ownerName)}
        {field("owner_phone", s.ownerPhone, "tel")}
        {master ? (
          <button type="submit" className="min-h-12 w-full rounded-xl bg-brand px-4 font-bold text-white">{s.save}</button>
        ) : (
          <p className="text-sm text-slate-600">{s.ownerOnly}</p>
        )}
      </form>
      {notice && <p role="status" className="pop-in mt-3 flex items-center gap-2 rounded-xl bg-green-50 p-3 font-medium text-green-800"><CheckCircle2 className="size-5" /> {notice}</p>}
      <ErrorNote message={problem} />
      {data && (
        <p data-testid="whatsapp-mode" className="mt-3 flex items-start gap-2 text-sm text-slate-600">
          <MessageCircle className={`mt-0.5 size-4 shrink-0 ${data.whatsapp_auto ? "text-green-700" : ""}`} /> {data.whatsapp_auto ? s.autoOn : s.autoOff}
        </p>
      )}
    </Card>
  );
}
