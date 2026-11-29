// Every backend call goes through this file.

import { geminiKey } from "./gemini";
import { languageInfo, storedLanguage, STRINGS } from "./i18n";

const BASE_URL = (import.meta.env.VITE_API_URL ?? "http://localhost:8000").replace(/\/$/, "");

export type IntentType =
  | "add_credit" | "record_payment" | "check_balance" | "record_sale" | "stock_check"
  | "place_order" | "daily_summary" | "add_customer" | "question" | "confirm" | "cancel" | "unknown";

export type ParserName = "llm" | "rules";

export interface OrderLineIntent {
  item: string;
  qty: number;
  unit: string | null;
  item_id: number | null;
}

export interface Intent {
  type: IntentType;
  customer: string | null;
  item: string | null;
  qty: number | null;
  unit: string | null;
  amount: number | null;
  items: OrderLineIntent[];
  confidence: number;
  parser: ParserName;
  llm_error: string | null;
  reply: string | null;
  customer_id: number | null;
  item_id: number | null;
}

/** One exchange, so the AI can understand a follow-up such as "make it 300". */
export interface Turn { said: string; replied: string }

export interface Customer { id: number; name: string; phone: string; balance: number }

export interface Transaction {
  id: number;
  customer_id: number;
  type: "udhaar" | "payment";
  amount: number;
  mode: "cash" | "upi" | null;
  note: string;
  created_at: string;
}

export interface Item {
  id: number;
  name: string;
  qty: number;
  unit: string;
  price: number;
  avg_daily_sales: number;
  case_size: number;
  distributor_id: number;
  days_left: number | null;
  low_stock: boolean;
  suggested_qty: number;
}

export interface Distributor { id: number; name: string; phone: string; items: string[] }

export interface Order {
  id: number;
  distributor_id: number;
  distributor_name: string;
  lines: { item_id: number; name: string; qty: number; unit: string }[];
  status: "Sent" | "Delivered";
  created_at: string;
  whatsapp_url: string;
}

export interface Activity {
  id: string;
  kind: "udhaar" | "payment" | "sale";
  customer: string | null;
  mode: "cash" | "upi" | null;
  item: string | null;
  qty: number | null;
  unit: string | null;
  amount: number;
  created_at: string;
}

export interface TodaySummary {
  total_sales: number;
  cash: number;
  upi: number;
  credit: number;
  udhaar_given: number;
  payments_collected: number;
  total_outstanding: number;
  recent_activity: Activity[];
}

export interface DaySales { date: string; total: number; cash: number; upi: number; credit: number }

export interface UpiResult {
  amount: number;
  payer_name: string;
  app: string;
  message: string;
  customer: Customer;
  new_balance: number;
}

export interface ShopWord {
  id: number;
  word: string;
  target_type: "customer" | "item";
  target_id: number;
  target_name: string;
}

export class ApiError extends Error {
  readonly offline: boolean;
  constructor(message: string, offline = false) {
    super(message);
    this.offline = offline;
  }
}

type Listener = (online: boolean) => void;
let connectionListener: Listener = () => {};
export function onConnectionChange(listener: Listener) {
  connectionListener = listener;
}

const keyHeader = (key: string): Record<string, string> => (key ? { "X-Gemini-Key": key } : {});

async function request<T>(path: string, method = "GET", body?: unknown, extra: Record<string, string> = {}): Promise<T> {
  const lang = storedLanguage();
  const headers: Record<string, string> = { "Accept-Language": lang, ...extra };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    connectionListener(false);
    throw new ApiError(STRINGS[lang].offlineError, true);
  }
  connectionListener(true);
  if (!response.ok) {
    const detail = await response.json().then((d) => d?.detail).catch(() => null);
    throw new ApiError(typeof detail === "string" ? detail : STRINGS[lang].serverError(response.status));
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export const apiBaseUrl = BASE_URL;

export const exportUrl = (lang: string, customerId?: number) =>
  `${BASE_URL}/export/customers${customerId === undefined ? "" : `/${customerId}`}.xlsx?lang=${lang}`;

export const api = {
  parse: (text: string, history: Turn[] = []) =>
    request<Intent>("/parse", "POST", { text, language: languageInfo(storedLanguage()).speech, history }, keyHeader(geminiKey())),
  checkGemini: (key: string) =>
    request<{ ok: boolean; error: string | null }>("/gemini/check", "POST", undefined, keyHeader(key)),
  customers: () => request<Customer[]>("/customers"),
  addCustomer: (body: { name: string; phone: string }) => request<Customer>("/customers", "POST", body),
  transactions: (customerId: number) => request<Transaction[]>(`/customers/${customerId}/transactions`),
  addTransaction: (body: {
    customer_id?: number;
    customer_name?: string;
    type: "udhaar" | "payment";
    amount: number;
    mode?: "cash" | "upi";
  }) => request<{ customer: Customer }>("/transactions", "POST", body),
  items: () => request<Item[]>("/items"),
  addSale: (body: { item_id: number; qty: number; unit: string | null; mode: "cash" | "upi" }) =>
    request<{ sale: { amount: number }; item: Item }>("/sales", "POST", body),
  distributors: () => request<Distributor[]>("/distributors"),
  orders: () => request<Order[]>("/orders"),
  createOrders: (lines: { item_id: number; qty: number; unit: string | null }[]) =>
    request<Order[]>("/orders", "POST", { lines }),
  setOrderStatus: (id: number, status: Order["status"]) => request<Order>(`/orders/${id}`, "PATCH", { status }),
  today: () => request<TodaySummary>("/summary/today"),
  week: () => request<DaySales[]>("/summary/week"),
  simulateUpi: () => request<UpiResult>("/upi/simulate", "POST"),
  shopWords: () => request<ShopWord[]>("/shop-words"),
  addShopWord: (body: { word: string; target_type: ShopWord["target_type"]; target_id: number }) =>
    request<ShopWord>("/shop-words", "POST", body),
  deleteShopWord: (id: number) => request<void>(`/shop-words/${id}`, "DELETE"),
  reset: () => request<{ ok: boolean }>("/reset", "POST"),
  health: () => request<{ reset_allowed: boolean }>("/health"),
};
