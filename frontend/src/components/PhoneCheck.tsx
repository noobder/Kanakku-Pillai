// Checks a customer's mobile number: send a code to it, type the code the customer got. Shown wherever a number is
// saved for a customer (a new customer, a first number, an edit).
import { CircleCheck, KeyRound, LoaderCircle, Send } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { isChecked, keepPass, keepSent, numberKey, onOtpChange, otpRequired, otpVersion, sentTo, setOtpRequired } from "../lib/otp";

/** Sends the code (also used when the owner asks for it by voice). */
export async function sendCode(phone: string) {
  const result = await api.otpSend(phone);
  keepSent(phone, result);
  return result;
}

/** Checks the code the customer got; afterwards the number has a pass for the next save. */
export async function verifyCode(phone: string, code: string) {
  const result = await api.otpVerify(phone, code);
  keepPass(phone, result.token);
}

let settingsAsked = false;
/** Whether this shop checks numbers; asked once. */
export function useOtpRequired() {
  useSyncExternalStore(onOtpChange, otpVersion);
  useEffect(() => {
    if (settingsAsked) return;
    settingsAsked = true;
    api.otpSettings().then((s) => setOtpRequired(s.required), () => (settingsAsked = false));
  }, []);
  return otpRequired();
}

export const phoneReady = (phone: string) => numberKey(phone).length === 10;

export default function PhoneCheck({ phone }: { phone: string }) {
  const { t } = useI18n();
  const o = t.otp;
  useSyncExternalStore(onOtpChange, otpVersion);
  const required = useOtpRequired();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const key = numberKey(phone);
  useEffect(() => {
    setCode("");
    setProblem(undefined);
  }, [key]);

  if (!required || !phoneReady(phone)) return null;
  if (isChecked(phone)) {
    return (
      <p data-testid="phone-checked" className="mb-3 flex items-center gap-2 rounded-xl bg-green-50 p-2 font-semibold text-green-800">
        <CircleCheck className="size-5" /> {o.checked}
      </p>
    );
  }
  const sent = sentTo(phone);

  async function send() {
    setBusy(true);
    setProblem(undefined);
    try {
      await sendCode(phone);
    } catch (reason) {
      setProblem((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function check(value: string) {
    setCode(value);
    if (value.replace(/\D/g, "").length !== 6) return;
    setBusy(true);
    setProblem(undefined);
    try {
      await verifyCode(phone, value);
    } catch (reason) {
      setProblem((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="phone-check" className="mb-3 space-y-2 rounded-xl border border-amber-300 bg-amber-50/70 p-3 text-slate-800">
      <p className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="size-4" /> {o.why}</p>
      {sent ? (
        <>
          <p className="text-sm">{sent.sent_by === "demo" ? o.demo(sent.demo_code ?? "") : o.sentTo(sent.to)}</p>
          <input value={code} onChange={(e) => void check(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={8}
            placeholder={o.codeAsk} aria-label={o.codeAsk} className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-lg tracking-widest outline-none focus:border-brand" />
          <button type="button" onClick={() => void send()} disabled={busy} className="text-sm font-semibold text-brand-dark underline disabled:opacity-50">{o.again}</button>
        </>
      ) : (
        <button type="button" onClick={() => void send()} disabled={busy} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border-2 border-brand bg-white font-bold text-brand-dark disabled:opacity-50">
          {busy ? <LoaderCircle className="size-5 animate-spin" /> : <Send className="size-5" />} {o.send}
        </button>
      )}
      {busy && sent && <LoaderCircle className="size-5 animate-spin" />}
      {problem && <p role="alert" className="text-sm font-semibold text-red-700">{problem}</p>}
    </div>
  );
}
