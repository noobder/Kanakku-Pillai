import { CheckCircle2, MessageCircle, Send } from "lucide-react";
import { useState } from "react";
import Restock from "../components/Restock";
import Suppliers from "../components/Suppliers";
import { Card, ErrorNote, SectionTitle } from "../components/ui";
import { api, type Order } from "../lib/api";
import { num, when } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";

export default function OrderPage({ version, onChanged }: { version: number; onChanged: () => void }) {
  const { lang, t } = useI18n();
  const orders = useData(api.orders, [version]);
  const [error, setError] = useState<string>();

  async function toggle(order: Order) {
    setError(undefined);
    try {
      await api.setOrderStatus(order.id, order.status === "Sent" ? "Delivered" : "Sent");
      onChanged();
    } catch (reason) {
      setError((reason as Error).message);
    }
  }

  return (
    <div>
      <ErrorNote message={error ?? orders.error} />
      <Restock version={version} onChanged={onChanged} />
      <div className="mt-6">
        <Suppliers version={version} onChanged={onChanged} />
      </div>

      <SectionTitle>{t.pastOrders}</SectionTitle>
      {orders.data?.length === 0 && <p className="text-slate-600">{t.noOrders}</p>}
      <div className="grid gap-2 md:grid-cols-2 lg:gap-3 xl:grid-cols-3">
        {orders.data?.map((order) => (
          <Card key={order.id}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-bold">{order.distributor_name}</p>
                <p className="text-sm text-slate-600">{when(order.created_at, languageInfo(lang).locale)}</p>
              </div>
              <button
                onClick={() => void toggle(order)}
                title={t.tapToChange}
                data-status={order.status}
                className={`flex min-h-11 items-center gap-1 rounded-full px-4 text-left font-bold ${order.status === "Delivered" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-900"}`}
              >
                {order.status === "Delivered" ? <CheckCircle2 className="size-5" /> : <Send className="size-5" />}
                {order.status === "Delivered" ? t.statusDelivered : t.statusSent}
              </button>
            </div>
            <ul className="mt-2">
              {order.lines.map((line) => (
                <li key={line.item_id}>
                  {line.name}: <b>{num(line.qty)} {t.units[line.unit] ?? line.unit}</b>
                </li>
              ))}
            </ul>
            <a href={order.whatsapp_url} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-11 items-center gap-2 font-semibold text-green-700">
              <MessageCircle className="size-5" /> {t.sendWhatsApp}
            </a>
          </Card>
        ))}
      </div>
    </div>
  );
}
