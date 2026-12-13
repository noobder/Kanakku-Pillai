// The customer's side of the API. Its own sign-in (a code sent to the customer's phone), never the shop's.

import { apiBase } from "../lib/api";
import type { PortalLang } from "./strings";

// Built app: always this page's own address + /api (nginx, or the phone simulator, passes it to the backend), so
// the requests leave from wherever the page was opened. In development, the API's own address.
const BASE = import.meta.env.DEV ? apiBase() : `${globalThis.location?.origin ?? ""}/api`;
/** The speech-to-speech conversation with the shop's assistant (Gemini Live). */
export const liveUrl = () => `${BASE.replace(/^http/, "ws")}/portal/live`;
const TOKEN_KEY = "kp-portal-token";
const LANG_KEY = "kp-portal-lang";

export interface PortalItem { id: number; name: string; unit: string; unit_name: string; price: number; stock: number; available: boolean }
export interface CartLine { item_id: number; name: string; qty: number; unit: string; rate: number; amount: number }
export type OrderStatus = "new" | "accepted" | "ready" | "completed" | "cancelled";
export interface CustomerOrder {
  id: number; name: string; phone: string; lines: CartLine[]; total: number; pickup: boolean; address: string; note: string;
  status: OrderStatus; pay_mode: PayMode | null; pay_choice: PayMode | null; paid: boolean; customer_id: number | null;
  reason: string; handled_by: string; came_from: string;
  created_at: string; updated_at: string; count: number;
}
export type PayMode = "cash" | "upi" | "credit";
export interface ShopInfo { shop_name: string; ai: boolean; code_by: string; sms_by: string; upi_here: boolean; order_url: string }
export interface AccountEntry { id: number; type: "udhaar" | "payment"; amount: number; mode: string | null; note: string; lines: CartLine[]; created_at: string }
export interface Account { name: string; phone: string; balance: number; entries: AccountEntry[] }
export interface AssistantReply { reply: string; cart: CartLine[]; total: number; checkout: boolean; by: "ai" | "rules"; heard?: string }

const read = (key: string) => {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
};
const write = (key: string, value: string) => {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* private mode: kept for this visit only */
  }
};

export const portalToken = () => read(TOKEN_KEY);
export const setPortalToken = (token: string) => write(TOKEN_KEY, token);
export function portalLang(): PortalLang {
  const saved = read(LANG_KEY);
  if (saved === "en" || saved === "hi" || saved === "ta") return saved;
  const browser = (globalThis.navigator?.language ?? "en").slice(0, 2);
  return browser === "hi" || browser === "ta" ? browser : "en";
}
export const setPortalLang = (lang: PortalLang) => write(LANG_KEY, lang);

export class PortalError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
  }
}

async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "Accept-Language": portalLang() };
  if (portalToken()) headers["X-Portal-Token"] = portalToken();
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new PortalError("offline");
  }
  if (response.status === 401 && path !== "/portal/login") setPortalToken("");
  if (!response.ok) {
    const detail = await response.json().then((d) => d?.detail).catch(() => null);
    throw new PortalError(typeof detail === "string" ? detail : `HTTP ${response.status}`, response.status);
  }
  return (await response.json()) as T;
}

export const portal = {
  shop: () => call<ShopInfo>("/portal/shop"),
  sendCode: (phone: string) => call<{ sent_by: string; demo_code?: string; known: boolean; name: string; to: string }>("/portal/code", "POST", { phone }),
  login: (phone: string, code: string, name: string) => call<{ token: string; name: string; phone: string; customer_id: number }>("/portal/login", "POST", { phone, code, name }),
  me: () => call<{ name: string; phone: string }>("/portal/me"),
  logout: () => call<{ ok: boolean }>("/portal/logout", "POST"),
  items: () => call<PortalItem[]>("/portal/items"),
  assistant: (text: string, cart: CartLine[], history: { said: string; replied: string }[]) =>
    call<AssistantReply>("/portal/assistant", "POST", { text, cart: cart.map((l) => ({ item_id: l.item_id, qty: l.qty })), history }),
  /** The customer's voice (base64 WAV) straight to Gemini: it hears and understands in one step. */
  voice: (audio: string, cart: CartLine[], history: { said: string; replied: string }[]) =>
    call<AssistantReply>("/portal/assistant/voice", "POST", { audio, cart: cart.map((l) => ({ item_id: l.item_id, qty: l.qty })), history }),
  place: (cart: CartLine[], pickup: boolean, address: string, note: string) =>
    call<CustomerOrder>("/portal/orders", "POST", { lines: cart.map((l) => ({ item_id: l.item_id, qty: l.qty })), pickup, address, note }),
  orders: () => call<CustomerOrder[]>("/portal/orders"),
  cancel: (id: number) => call<CustomerOrder>(`/portal/orders/${id}/cancel`, "POST"),
  pay: (id: number, mode: PayMode) => call<CustomerOrder>(`/portal/orders/${id}/pay`, "POST", { mode }),
  account: () => call<Account>("/portal/account"),
};
