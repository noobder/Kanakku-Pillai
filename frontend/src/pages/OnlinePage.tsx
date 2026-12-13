// Online orders: what customers ordered from their phone, and the QR code that opens the ordering page.
// Owner, admins and workers: accept, pack, hand over (saved as a bill) or cancel.

import QRCode from "qrcode";
import { Check, ClipboardCopy, ExternalLink, HandCoins, LoaderCircle, MapPin, Printer, Store, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Card, ErrorNote, Loading } from "../components/ui";
import { api, type OnlineOrder } from "../lib/api";
import { inr, num } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { useIsAdmin } from "../lib/role";
import { useData } from "../lib/useData";

const isLocal = (url: string) => /\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url);

export default function OnlinePage({ version, onChanged, isMaster }: { version: number; onChanged: () => void; isMaster: boolean }) {
  const { t } = useI18n();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 4_000); // new orders show up by themselves
    return () => window.clearInterval(timer);
  }, []);
  const orders = useData(api.onlineOrders, [version, tick]);
  const [busy, setBusy] = useState<number>();
  const [error, setError] = useState<string>();

  async function step(order: OnlineOrder, what: "accept" | "ready" | "cancel" | "complete", body?: { mode?: "cash" | "upi" | "credit"; reason?: string }) {
    setBusy(order.id);
    setError(undefined);
    try {
      await api.onlineStep(order.id, what, body);
      setTick((n) => n + 1);
      onChanged(); // a handed-over order changes stock, sales and credit
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  const all = orders.data ?? [];
  const column = (status: OnlineOrder["status"]) => all.filter((o) => o.status === status).sort((a, b) => a.id - b.id);
  const done = all.filter((o) => o.status === "completed" || o.status === "cancelled");

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-extrabold">{t.online.title}</h2>
        <p className="text-slate-600">{t.online.sub}</p>
      </div>
      <ErrorNote message={error ?? orders.error} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-5">
          {!orders.data && !orders.error && <Loading />}
          {orders.data && all.length === 0 && <Card><p className="text-slate-600">{t.online.noOrders}</p></Card>}
          {orders.data && all.length > 0 && (
            <div className="grid gap-4 lg:grid-cols-3">
              {(["new", "accepted", "ready"] as const).map((status) => (
                <section key={status} aria-label={t.online.columns[status]} data-testid={`online-${status}`} className="rounded-3xl border border-slate-200 bg-slate-50 p-3">
                  <h3 className="mb-2 flex items-center justify-between px-1 font-bold">
                    {t.online.columns[status]}
                    <span className="rounded-full bg-white px-2.5 text-sm">{column(status).length}</span>
                  </h3>
                  <div className="space-y-3">
                    {column(status).length === 0 && <p className="px-1 text-sm text-slate-600">{t.online.none}</p>}
                    {column(status).map((order) => <OrderCard key={order.id} order={order} busy={busy === order.id} onStep={step} />)}
                  </div>
                </section>
              ))}
            </div>
          )}
          {done.length > 0 && (
            <details className="rounded-3xl border border-slate-200 bg-white p-4">
              <summary className="cursor-pointer font-bold">{t.online.columns.done} ({done.length})</summary>
              <ul className="mt-2 divide-y divide-slate-100">
                {done.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span><span className="font-semibold">#{o.id} {o.name}</span> <span className="text-sm text-slate-600">{o.lines.map((l) => `${l.name} ${num(l.qty)}`).join(", ")}</span></span>
                    <span className={`text-sm font-semibold ${o.status === "cancelled" ? "text-red-700" : "text-green-700"}`}>
                      {o.status === "cancelled" ? `${t.online.cancelled}${o.reason === "by_customer" ? ` (${t.online.byCustomer})` : ""}` : `${inr(o.total)} · ${o.pay_mode ? t.online.paid[o.pay_mode] : ""}`}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <QrCard isMaster={isMaster} />
      </div>
    </div>
  );
}

function OrderCard({ order, busy, onStep }: { order: OnlineOrder; busy: boolean; onStep: (o: OnlineOrder, what: "accept" | "ready" | "cancel" | "complete", body?: { mode?: "cash" | "upi" | "credit"; reason?: string }) => Promise<void> }) {
  const { t } = useI18n();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const minutes = Math.max(0, Math.round((Date.now() - new Date(order.created_at).getTime()) / 60_000));
  const unit = (u: string) => t.units[u] ?? u;
  return (
    <article data-testid="online-order" className="rise rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-bold">#{order.id} · {order.name}</p>
          <p className="text-xs text-slate-600">{t.online.ago(minutes)}{order.handled_by ? ` · ${t.online.handled(order.handled_by)}` : ""}</p>
        </div>
        <p className="shrink-0 text-lg font-extrabold">{inr(order.total)}</p>
      </div>
      <ul className="my-2 space-y-0.5 text-sm">
        {order.lines.map((l) => <li key={l.item_id} className="flex justify-between gap-2"><span>{l.name} <span className="text-slate-600">{num(l.qty)} {unit(l.unit)}</span></span><span>{inr(l.amount)}</span></li>)}
      </ul>
      <p className="flex items-start gap-1 text-sm font-medium">{order.pickup ? <><Store className="mt-0.5 size-4 shrink-0" />{t.online.pickup}</> : <><MapPin className="mt-0.5 size-4 shrink-0" />{t.online.delivery(order.address)}</>}</p>
      {order.note && <p className="mt-1 text-sm text-slate-700">{t.online.note(order.note)}</p>}
      {order.came_from && <p className="mt-1 font-mono text-xs text-slate-500" data-testid="online-from">{t.online.from(order.came_from)}</p>}
      <div className="mt-3 space-y-2">
        {busy && <LoaderCircle className="mx-auto size-5 animate-spin text-brand-dark" />}
        {!busy && order.status === "new" && <button type="button" onClick={() => void onStep(order, "accept")} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand font-bold text-white"><Check className="size-4" />{t.online.accept}</button>}
        {!busy && order.status === "accepted" && <button type="button" onClick={() => void onStep(order, "ready")} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand font-bold text-white"><Check className="size-4" />{t.online.ready}</button>}
        {!busy && (order.status === "accepted" || order.status === "ready") && (
          <div data-testid="online-pay">
            {order.paid && order.pay_mode ? (
              <>
                <p className="mb-1 flex items-center gap-1 rounded-lg bg-green-50 p-2 text-sm font-semibold text-green-700"><Check className="size-4" />{t.online.choice[order.pay_mode]}</p>
                <button type="button" onClick={() => void onStep(order, "complete")} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border-2 border-brand font-bold text-brand-dark"><HandCoins className="size-4" />{t.online.handOverPaid}</button>
              </>
            ) : order.pay_choice === "cash" ? (
              <>
                <p className="mb-1 rounded-lg bg-amber-50 p-2 text-sm font-semibold text-amber-900">{t.online.choice.cash}</p>
                <button type="button" onClick={() => void onStep(order, "complete", { mode: "cash" })} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border-2 border-brand font-bold text-brand-dark"><HandCoins className="size-4" />{t.online.cashReceived}</button>
                <p className="mb-1 mt-2 text-xs text-slate-600">{t.online.otherWay}</p>
                <div className="flex flex-wrap gap-1">
                  {(["upi", "credit"] as const).map((mode) => (
                    <button key={mode} type="button" onClick={() => void onStep(order, "complete", { mode })} className="min-h-10 flex-auto whitespace-nowrap rounded-xl border border-slate-300 px-3 text-sm font-semibold">{t.online.pay[mode]}</button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <p className="mb-1 text-xs text-slate-600">{t.online.waitingPay}</p>
                <p className="mb-1 flex items-center gap-1 text-sm font-semibold"><HandCoins className="size-4" />{t.online.handOver}</p>
                <div className="flex flex-wrap gap-1">
                  {(["cash", "upi", "credit"] as const).map((mode) => (
                    <button key={mode} type="button" onClick={() => void onStep(order, "complete", { mode })} className="min-h-11 flex-auto whitespace-nowrap rounded-xl border-2 border-brand px-3 text-sm font-bold text-brand-dark">{t.online.pay[mode]}</button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        {!busy && !cancelling && !order.paid && <button type="button" onClick={() => setCancelling(true)} className="flex min-h-10 w-full items-center justify-center gap-1 rounded-xl text-sm font-semibold text-slate-600"><X className="size-4" />{t.online.cancel}</button>}
        {!busy && cancelling && (
          <div className="flex gap-1">
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={120} placeholder={t.online.cancelReason} aria-label={t.online.cancelReason} className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-300 px-2 text-sm outline-none focus:border-brand" />
            <button type="button" onClick={() => void onStep(order, "cancel", { reason })} className="min-h-11 rounded-xl bg-red-600 px-3 text-sm font-bold text-white">{t.online.cancel}</button>
          </div>
        )}
      </div>
    </article>
  );
}

function QrCard({ isMaster }: { isMaster: boolean }) {
  const { t } = useI18n();
  const admin = useIsAdmin();
  const saved = useData(api.portalLink, []);
  const [link, setLink] = useState("");
  const [typed, setTyped] = useState("");
  const [image, setImage] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!saved.data) return;
    const base = (saved.data.url || window.location.origin).replace(/\/$/, "");
    setLink(`${base}/order`);
    setTyped(saved.data.url);
  }, [saved.data]);
  useEffect(() => {
    if (link) void QRCode.toDataURL(link, { width: 480, margin: 1 }).then(setImage);
  }, [link]);

  const print = () => {
    const page = window.open("", "_blank", "width=600,height=800");
    if (!page) return;
    page.document.title = t.online.qrTitle;
    const box = page.document.createElement("div");
    box.style.cssText = "font-family:sans-serif;text-align:center;padding:40px";
    const heading = page.document.createElement("h1");
    heading.textContent = t.online.qrTitle;
    const picture = page.document.createElement("img");
    picture.src = image;
    picture.alt = t.online.qrAlt;
    picture.style.width = "360px";
    const hint = page.document.createElement("p");
    hint.textContent = t.online.qrHint;
    hint.style.fontSize = "20px";
    box.append(heading, picture, hint);
    page.document.body.append(box);
    picture.onload = () => page.print();
  };

  return (
    <Card>
      <h3 className="text-lg font-bold">{t.online.qrTitle}</h3>
      <p className="mb-3 text-sm text-slate-600">{t.online.qrHint}</p>
      {image ? <img src={image} alt={t.online.qrAlt} data-testid="online-qr" className="mx-auto size-56 rounded-xl bg-white p-2" /> : <Loading />}
      <p className="mt-2 break-all text-center text-sm font-semibold">{link}</p>
      {isLocal(link) && <p role="status" className="mt-2 rounded-xl bg-amber-50 p-2 text-sm text-amber-900">{t.online.localWarn}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={print} disabled={!image} className="flex min-h-11 items-center justify-center gap-1 rounded-xl border-2 border-slate-300 text-sm font-bold"><Printer className="size-4" />{t.online.print}</button>
        <button type="button" onClick={() => void navigator.clipboard?.writeText(link).then(() => setNote(t.online.copied))} className="flex min-h-11 items-center justify-center gap-1 rounded-xl border-2 border-slate-300 text-sm font-bold"><ClipboardCopy className="size-4" />{t.online.copy}</button>
      </div>
      <a href={link} target="_blank" rel="noreferrer" className="mt-2 flex min-h-11 items-center justify-center gap-1 rounded-xl text-sm font-bold text-brand-dark"><ExternalLink className="size-4" />{t.online.open}</a>
      {isMaster && admin && (
        <form onSubmit={(e) => { e.preventDefault(); void api.setPortalLink(typed.trim()).then((r) => { setLink(`${(r.url || window.location.origin).replace(/\/$/, "")}/order`); setNote(`${t.online.linkLabel}: ✓`); }, (er: Error) => setNote(er.message)); }} className="mt-3 border-t border-slate-200 pt-3">
          <label className="block text-sm font-semibold">{t.online.linkLabel}
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="https://myshop.example.com" maxLength={200} className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 font-normal outline-none focus:border-brand" />
          </label>
          <p className="mt-1 text-xs text-slate-600">{t.online.linkHint}</p>
          <button type="submit" className="mt-2 min-h-11 w-full rounded-xl bg-brand font-bold text-white">{t.online.linkSave}</button>
        </form>
      )}
      {note && <p role="status" className="mt-2 text-center text-sm font-semibold text-green-700">{note}</p>}
    </Card>
  );
}
