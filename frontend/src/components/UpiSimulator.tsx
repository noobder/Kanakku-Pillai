import { CheckCircle2, IndianRupee } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { inr } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { speak } from "../lib/voice";

interface Toast {
  ok: boolean;
  title: string;
  detail?: string;
}

/** Floating button that fakes an incoming UPI payment, with a speaker-box announcement. */
export default function UpiSimulator({ onChanged }: { onChanged: () => void }) {
  const { lang, t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast>();

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(undefined), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function simulate() {
    setBusy(true);
    try {
      const result = await api.simulateUpi();
      void speak(t.upiSpeech(result.app, result.amount), lang);
      setToast({
        ok: true,
        title: t.upiToast(result.customer.name, inr(result.amount)),
        detail: t.upiDetail(inr(result.amount), result.payer_name, result.app),
      });
      onChanged();
    } catch (reason) {
      setToast({ ok: false, title: (reason as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {toast && (
        <div
          role="status"
          onClick={() => setToast(undefined)}
          className={`fixed inset-x-3 top-3 z-30 mx-auto flex max-w-md items-start gap-3 rounded-2xl p-4 text-white shadow-xl ${toast.ok ? "bg-green-700" : "bg-red-600"}`}
        >
          <CheckCircle2 className="size-7 shrink-0" />
          <div>
            <p className="text-lg font-bold">{toast.title}</p>
            {toast.detail && <p className="text-sm opacity-90">{toast.detail}</p>}
          </div>
        </div>
      )}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-20 mx-auto flex max-w-md justify-end px-3 md:max-w-3xl lg:bottom-6 lg:left-60 lg:max-w-none lg:px-8">
        <button
          onClick={() => void simulate()}
          disabled={busy}
          data-testid="upi"
          className="pointer-events-auto flex min-h-11 items-center gap-1.5 rounded-full bg-slate-900 px-3 text-xs font-bold text-white shadow-lg disabled:opacity-60"
        >
          <IndianRupee className="size-5 text-green-400" />
          {busy ? t.upiBusy : t.upiButton}
        </button>
      </div>
    </>
  );
}
