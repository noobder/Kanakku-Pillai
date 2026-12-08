import { MessageCircle, Phone, PhoneCall, Trash2 } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Card, ErrorNote, Loading } from "./ui";
import { api, type Item, type Purchase, type PurchaseChange } from "../lib/api";
import { inr, num, when } from "../lib/format";
import { geminiKey, onGeminiKeyChange } from "../lib/gemini";
import { languageInfo, useI18n } from "../lib/i18n";
import { liveSupported, startConversation, type Conversation, type LiveState } from "../lib/live";
import { useData } from "../lib/useData";

const BUTTON = "flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 py-2 text-center font-bold disabled:opacity-50";
const PRIMARY = `${BUTTON} bg-green-700 text-white`;
const OUTLINE = `${BUTTON} border-2 border-slate-300 bg-white text-slate-800`;
const FIELD = "min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-2 outline-none focus:border-brand";

interface Row { item_id: number; name: string; qty: string; unit: string; rate: string; note: string }

const toRows = (purchase: Purchase): Row[] =>
  purchase.lines.map((l) => ({ item_id: l.item_id, name: l.name, qty: String(l.qty), unit: l.unit, rate: l.rate ? String(l.rate) : "", note: l.note }));

function UpiPay({ link, upiId, total }: { link: string; upiId: string; total: number }) {
  const { t } = useI18n();
  const [image, setImage] = useState<string>();
  useEffect(() => void QRCode.toDataURL(link, { width: 220, margin: 1 }).then(setImage), [link]);
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-green-50 p-3">
      {image && <img src={image} alt={t.restock.qrAlt} className="size-40 rounded-lg bg-white p-1" />}
      <div className="min-w-0">
        <p className="text-lg font-bold">{inr(total)}</p>
        <p className="break-all font-medium">{upiId}</p>
        <p className="mb-2 text-sm text-slate-700">{t.restock.scan}</p>
        <a href={link} className="inline-flex min-h-11 items-center rounded-xl bg-green-700 px-4 font-bold text-white">{t.restock.openUpi}</a>
      </div>
    </div>
  );
}

/** Gemini talks as the shop's assistant; a person at this computer plays the salesperson. */
function PracticeCall({ purchase, purpose, onRate, onClose }: {
  purchase: Purchase;
  purpose: "rates" | "confirm";
  onRate: (itemId: number, rate: number, note: string) => void;
  onClose: () => void;
}) {
  const { lang, t } = useI18n();
  const r = t.restock;
  const [state, setState] = useState<LiveState>("connecting");
  const [captions, setCaptions] = useState({ you: "", ai: "" });
  const [result, setResult] = useState<string>();
  const [error, setError] = useState<string>();
  const call = useRef<Conversation | null>(null);
  const rateRef = useRef(onRate);
  rateRef.current = onRate;

  useEffect(() => {
    let last: "you" | "ai" | undefined;
    call.current = startConversation(
      geminiKey(),
      languageInfo(lang).speech,
      {
        onState: setState,
        onTranscript: (who, text) => {
          const fresh = last !== who;
          last = who;
          setCaptions((c) => ({ ...c, [who]: fresh ? text : c[who] + text }));
        },
        onTurnEnd: () => {},
        onProposal: async () => ({ status: "failed", message: "" }),
        onConfirm: async () => ({ status: "failed", message: "" }),
        onCancel: () => {},
        onProblem: (problem) => setError(t.liveProblem(problem)),
        onRate: (itemId, rate, note) => rateRef.current(itemId, rate, note),
        onCallEnded: (agreed, summary) => setResult(`${agreed ? r.agreed : r.notAgreed} ${summary}`),
      },
      { purchase_id: purchase.id, purpose },
    );
    return () => call.current?.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div data-testid="practice-call" className="space-y-2 rounded-2xl border-2 border-violet-600 bg-violet-50 p-3">
      <p className="flex items-center gap-2 font-bold text-violet-900"><PhoneCall className="size-5" /> {r.practice}</p>
      <p className="text-sm text-violet-950">{r.practiceNote(purchase.supplier.name)}</p>
      <p aria-live="polite" className="font-semibold">
        {{ connecting: t.liveConnecting, listening: t.listening, speaking: t.liveSpeaking, ended: r.callOver }[state]}
      </p>
      {captions.ai && <p className="rounded-xl bg-white p-2"><b>{r.assistant}:</b> {captions.ai}</p>}
      {captions.you && <p className="rounded-xl bg-white p-2"><b>{r.salesperson}:</b> {captions.you}</p>}
      {result && <p role="status" className="rounded-xl bg-green-50 p-2 font-medium text-green-900">{result}</p>}
      <ErrorNote message={error} />
      <button onClick={() => { call.current?.stop(); onClose(); }} className={OUTLINE}>{r.endCall}</button>
    </div>
  );
}

function PurchaseCard({ purchase, items, onChanged }: { purchase: Purchase; items: Item[]; onChanged: () => void }) {
  const { lang, t } = useI18n();
  const r = t.restock;
  const [rows, setRows] = useState<Row[]>(() => toRows(purchase));
  const [dirty, setDirty] = useState(false);
  const [calling, setCalling] = useState<"rates" | "confirm">();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const hasKey = Boolean(useSyncExternalStore(onGeminiKeyChange, geminiKey)) && liveSupported();

  // Take the server's version when it changes, unless the owner is in the middle of editing.
  useEffect(() => {
    setRows(toRows(purchase));
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [purchase.updated_at]);

  const editable = ["draft", "rates", "approved"].includes(purchase.status);
  const total = rows.reduce((sum, row) => sum + Number(row.qty || 0) * Number(row.rate || 0), 0);
  const complete = rows.every((row) => Number(row.qty) > 0 && Number(row.rate) > 0);
  const others = items.filter((item) => !rows.some((row) => row.item_id === item.id));
  const lines = () => rows.map((row) => ({ item_id: row.item_id, qty: Number(row.qty), unit: row.unit, rate: row.rate ? Number(row.rate) : null, note: row.note }));

  function edit(index: number, change: Partial<Row>) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...change } : row)));
    setDirty(true);
  }

  async function send(...changes: PurchaseChange[]) {
    setBusy(true);
    setError(undefined);
    try {
      for (const change of changes) await api.changePurchase(purchase.id, change);
      setDirty(false);
      setCalling(undefined);
      onChanged();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const link = (href: string, icon: ReactNode, label: string) => (
    <a href={href} target={href.startsWith("tel:") ? undefined : "_blank"} rel="noreferrer" className={OUTLINE}>{icon} {label}</a>
  );
  const phone = purchase.supplier.phone;

  return (
    <Card>
      <div data-purchase={purchase.id} data-status={purchase.status} className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-lg font-bold">{purchase.supplier.name}</p>
            <p className="text-sm text-slate-600">
              #{purchase.id} · {when(purchase.created_at, languageInfo(lang).locale)}{purchase.source === "auto" && ` · ${r.auto}`}
            </p>
          </div>
          <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-bold text-amber-900">{r.status[purchase.status]}</span>
        </div>

        <ul className="space-y-2">
          {rows.map((row, i) => (
            <li key={row.item_id} data-line={row.name}>
              {editable ? (
                <div className="grid grid-cols-[minmax(0,1fr)_5rem_6rem_2.75rem] items-end gap-2">
                  <p className="min-w-0 break-words pb-2 font-semibold">{row.name} <span className="text-sm font-normal text-slate-600">({t.units[row.unit] ?? row.unit})</span></p>
                  <label className="text-xs font-semibold text-slate-600">{r.qty}
                    <input type="number" min="0" step="any" value={row.qty} onChange={(e) => edit(i, { qty: e.target.value })} className={`${FIELD} text-base text-slate-900`} />
                  </label>
                  <label className="text-xs font-semibold text-slate-600">{r.rate}
                    <input type="number" min="0" step="any" value={row.rate} onChange={(e) => edit(i, { rate: e.target.value })} className={`${FIELD} text-base text-slate-900`} />
                  </label>
                  <button disabled={rows.length === 1} aria-label={`${r.removeLine}: ${row.name}`} onClick={() => { setRows(rows.filter((_, n) => n !== i)); setDirty(true); }} className="flex size-11 items-center justify-center rounded-lg text-red-700 disabled:opacity-30">
                    <Trash2 className="size-5" />
                  </button>
                </div>
              ) : (
                <p className="flex justify-between gap-2">
                  <span className="font-semibold">{row.name}: {num(Number(row.qty))} {t.units[row.unit] ?? row.unit}</span>
                  <span>{row.rate && inr(Number(row.qty) * Number(row.rate))}</span>
                </p>
              )}
              {row.note && <p className="text-sm text-slate-600">{row.note}</p>}
            </li>
          ))}
        </ul>

        {editable && others.length > 0 && (
          <select
            value=""
            aria-label={r.addLine}
            onChange={(e) => {
              const item = items.find((i) => i.id === Number(e.target.value));
              if (!item) return;
              setRows([...rows, { item_id: item.id, name: item.name, qty: String(item.case_size), unit: item.unit, rate: "", note: "" }]);
              setDirty(true);
            }}
            className={FIELD}
          >
            <option value="">+ {r.addLine}</option>
            {others.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        )}
        {total > 0 && <p className="text-right text-xl font-extrabold">{r.total}: {inr(total)}</p>}
        <ErrorNote message={error} />

        {calling && (
          <PracticeCall
            purchase={purchase}
            purpose={calling}
            onClose={() => setCalling(undefined)}
            onRate={(itemId, rate, note) => {
              setRows((current) => current.map((row) => (row.item_id === itemId ? { ...row, rate: String(rate), note } : row)));
              setDirty(true);
            }}
          />
        )}

        {(purchase.status === "draft" || purchase.status === "rates") && (
          <>
            <p className="font-semibold">{r.step1}</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
              {hasKey && <button disabled={dirty} onClick={() => setCalling("rates")} className={`${BUTTON} bg-violet-700 text-white`}><PhoneCall className="size-5" /> {r.practiceRates}</button>}
              {link(purchase.ask_rates_url, <MessageCircle className="size-5" />, r.askWhatsApp)}
              {phone && link(`tel:+${phone}`, <Phone className="size-5" />, r.callMyself)}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
              <button disabled={busy || !dirty || rows.some((row) => !(Number(row.qty) > 0))} onClick={() => void send({ lines: lines() })} className={OUTLINE}>{r.save}</button>
              <button disabled={busy || !complete} onClick={() => void send(...(dirty ? [{ lines: lines() }] : []), { status: "approved" })} className={PRIMARY}>{r.approve}</button>
              <button disabled={busy} onClick={() => window.confirm(r.cancelAsk) && void send({ status: "cancelled" })} className={OUTLINE}>{r.cancelOrder}</button>
            </div>
          </>
        )}

        {purchase.status === "approved" && (
          <>
            <p className="font-semibold">{r.step2}</p>
            <div role="group" aria-label={r.payHow} className="grid grid-cols-2 gap-2">
              {(["upi", "later"] as const).map((mode) => (
                <button key={mode} aria-pressed={(purchase.pay_mode ?? "later") === mode} onClick={() => void send({ pay_mode: mode })} className={`${BUTTON} border-2 ${(purchase.pay_mode ?? "later") === mode ? "border-brand bg-brand-soft text-brand-dark" : "border-slate-300 bg-white"}`}>
                  {mode === "upi" ? r.payUpi : r.payLater}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
              {hasKey && <button disabled={dirty} onClick={() => setCalling("confirm")} className={`${BUTTON} bg-violet-700 text-white`}><PhoneCall className="size-5" /> {r.practiceConfirm}</button>}
              {link(purchase.confirm_url, <MessageCircle className="size-5" />, r.sendWhatsApp)}
              {phone && link(`tel:+${phone}`, <Phone className="size-5" />, r.callMyself)}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
              {dirty && <button disabled={busy} onClick={() => void send({ lines: lines() })} className={OUTLINE}>{r.save}</button>}
              <button disabled={busy || dirty} onClick={() => void send({ status: "confirmed" })} className={PRIMARY}>{r.markConfirmed}</button>
              <button disabled={busy} onClick={() => window.confirm(r.cancelAsk) && void send({ status: "cancelled" })} className={OUTLINE}>{r.cancelOrder}</button>
            </div>
          </>
        )}

        {(purchase.status === "confirmed" || (purchase.status === "received" && !purchase.paid)) && (
          <>
            {!purchase.paid && purchase.upi_link && <UpiPay link={purchase.upi_link} upiId={purchase.supplier.upi_id} total={purchase.total} />}
            {!purchase.paid && !purchase.upi_link && <p className="text-sm text-slate-700">{r.noUpi}</p>}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {purchase.status === "confirmed" && <button disabled={busy} onClick={() => window.confirm(r.receiveAsk) && void send({ status: "received" })} className={PRIMARY}>{r.received}</button>}
              {!purchase.paid && <button disabled={busy} onClick={() => window.confirm(r.paidAsk(inr(purchase.total))) && void send({ paid: true })} className={OUTLINE}>{r.markPaid}</button>}
            </div>
          </>
        )}
        {purchase.paid && <p className="font-bold text-green-800">{r.paid}</p>}
      </div>
    </Card>
  );
}

export default function Restock({ version, onChanged }: { version: number; onChanged: () => void }) {
  const { t } = useI18n();
  const r = t.restock;
  const purchases = useData(api.purchases, [version]);
  const items = useData(api.items, [version]);
  const [message, setMessage] = useState<string>();

  async function check() {
    try {
      const { added } = await api.checkStock();
      setMessage(added ? r.drafted(added) : r.nothingLow);
      onChanged();
    } catch (reason) {
      setMessage((reason as Error).message);
    }
  }

  const active = purchases.data?.filter((p) => p.status !== "cancelled" && !(p.status === "received" && p.paid)) ?? [];
  const finished = purchases.data?.filter((p) => !active.includes(p)) ?? [];

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-2xl font-extrabold">{r.title}</h2>
        <button onClick={() => void check()} className={`${BUTTON} bg-brand text-white`}>{r.check}</button>
      </div>
      <p className="text-slate-600">{r.intro}</p>
      {message && <p role="status" className="rounded-xl bg-green-50 p-3 font-medium text-green-800">{message}</p>}
      <ErrorNote message={purchases.error} />
      {!purchases.data && !purchases.error && <Loading />}
      {purchases.data && active.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-4 text-center">{r.none}</p>}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2 xl:items-start">
        {active.map((p) => <PurchaseCard key={p.id} purchase={p} items={items.data ?? []} onChanged={onChanged} />)}
      </div>
      {finished.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-brand-dark">{r.finished} ({finished.length})</summary>
          <ul className="space-y-1">
            {finished.map((p) => (
              <li key={p.id} className="flex flex-wrap justify-between gap-2 rounded-xl bg-white p-3">
                <span>#{p.id} {p.supplier.name}: {p.lines.map((l) => l.name).join(", ")}</span>
                <b>{r.status[p.status]} {p.total > 0 && inr(p.total)}</b>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
