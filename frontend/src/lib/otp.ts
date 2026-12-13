// Mobile numbers checked with a one-time code. The backend gives a pass for a number once the right code is typed;
// the next save that gives that number (a new customer, a first number, an edit) sends the pass along with it.

export interface CodeSent {
  sent_by: "sms" | "fast2sms" | "whatsapp" | "verify" | "simulator" | "demo";
  expires_in: number;
  to: string;
  demo_code?: string; // no SMS set up: the code is shown on the shop's screen
}

const passes = new Map<string, string>();
const sent = new Map<string, CodeSent>();
const listeners = new Set<() => void>();
let version = 0;

/** The same number however it was written: +91 98765 43210, 9876543210, 919876543210. */
export const numberKey = (phone: string) => phone.replace(/\D/g, "").slice(-10);

function changed() {
  version += 1;
  listeners.forEach((listener) => listener());
}

export const onOtpChange = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const otpVersion = () => version;

export function keepPass(phone: string, token: string) {
  passes.set(numberKey(phone), token);
  changed();
}

export const passFor = (phone?: string) => (phone && numberKey(phone).length === 10 ? passes.get(numberKey(phone)) ?? "" : "");
export const isChecked = (phone?: string) => Boolean(passFor(phone));

export function keepSent(phone: string, result: CodeSent) {
  sent.set(numberKey(phone), result);
  changed();
}
export const sentTo = (phone?: string) => (phone ? sent.get(numberKey(phone)) : undefined);

/** A pass works once: forget it after the save that used it. */
export function usedPass(phone?: string) {
  if (!phone || !passes.delete(numberKey(phone))) return;
  sent.delete(numberKey(phone));
  changed();
}

// Whether the shop checks numbers at all (CUSTOMER_OTP); set from GET /otp.
let required = true;
export const setOtpRequired = (value: boolean) => {
  if (value === required) return;
  required = value;
  changed();
};
export const otpRequired = () => required;
