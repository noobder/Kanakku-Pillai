// Every backend call goes through this file.

import { geminiKey } from "./gemini";
import { setToken, token } from "./session";
import { languageInfo, storedLanguage, STRINGS } from "./i18n";

const BASE_URL = (import.meta.env.VITE_API_URL ?? "http://localhost:8000").replace(/\/$/, "");

export type IntentType =
   | "bill"
  | "add_credit" | "record_payment" | "check_balance" | "record_sale" | "stock_check"
  | "place_order" | "daily_summary" | "add_customer" | "question" | "add_product" | "add_stock" | "set_stock" | "set_price" | "leave_note" | "open_page" | "confirm" | "cancel" | "unknown";

export type ParserName = "llm" | "rules";

export interface OrderLineIntent {
  item: string;
  qty: number;
  unit: string | null;
  item_id: number | null;
}

export interface ChatLine {
  who: "you" | "ai";
  text: string;
  created_at?: string;
}

export interface ChatDay {
  day: string;
  user_id: number;
  user: string;
}

export interface Note {
  id: number;
  author: string;
  text: string;
  done: boolean;
  created_at: string;
}

export interface Intent {
  note?: string | null;
  page?: string | null;
  phone?: string | null;
  bill_op?: "add" | "remove" | "set" | "read" | "done" | "pay" | "account" | "clear" | null;
  mode?: "cash" | "upi" | null;
  candidates?: number[];
  type: IntentType;
  customer: string | null;
  item: string | null;
  qty: number | null;
  unit: string | null;
  amount: number | null;
  price: number | null;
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
  per_day: number;
  rate_from: "typed" | "sales";
  sold_30: number;
  runs_out_on: string | null;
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
  aliases: string[];
  distributor_name: string;
  reorder_level: number;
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

export interface User {
  id: number;
  name: string;
  username: string;
  role: "master" | "admin" | "employee";
  status: "active" | "pending" | "rejected" | "disabled";
}

export interface Alert {
  level: "high" | "medium";
  type: "out_of_stock" | "low_stock" | "overdue" | "high_credit" | "approvals" | "failed_logins" | "approve_order" | "order_draft" | "supplier_due";
  name?: string;
  days?: number | null;
  amount?: number;
  count?: number;
  qty?: number;
  unit?: string;
}

export interface Dashboard {
  today: Omit<TodaySummary, "recent_activity">;
  week: DaySales[];
  customers: number;
  customers_owing: number;
  products: number;
  stock_value: number;
  alerts: Alert[];
}

export interface ActivityEntry {
  id: number;
  user_name: string;
  action: string;
  detail: Record<string, unknown>;
  created_at: string;
}

export interface ImportResult {
  saved: boolean;
  add: number;
  update: number;
  error: number;
  rows: { row: number; name: string; action: "add" | "update" | "error"; problem: string; price: number | null; qty: number | null; unit: string | null }[];
}

export interface ProductFields {
  name?: string;
  price?: number;
  qty?: number;
  add_qty?: number;
  unit?: string;
  avg_daily_sales?: number;
  reorder_level?: number;
  distributor?: string;
  distributor_phone?: string;
  active?: boolean;
}

export interface Supplier {
  id: number;
  name: string;
  phone: string;
  upi_id: string;
  items: string[];
}

export interface PurchaseLine { item_id: number; name: string; qty: number; unit: string; rate: number | null; note: string }

export interface Purchase {
  id: number;
  status: "draft" | "rates" | "approved" | "confirmed" | "received" | "cancelled";
  lines: PurchaseLine[];
  total: number;
  pay_mode: "upi" | "later" | null;
  paid: boolean;
  source: "auto" | "manual";
  created_at: string;
  updated_at: string;
  supplier: Omit<Supplier, "items">;
  upi_link: string | null;
  ask_rates_url: string;
  confirm_url: string;
}

export interface PurchaseChange {
  lines?: Omit<PurchaseLine, "name">[];
  status?: "approved" | "confirmed" | "received" | "cancelled";
  pay_mode?: "upi" | "later";
  paid?: boolean;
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
  if (token()) headers.Authorization = `Bearer ${token()}`;
  const form = body instanceof FormData;
  if (body !== undefined && !form) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    connectionListener(false);
    throw new ApiError(STRINGS[lang].offlineError, true);
  }
  connectionListener(true);
  // The sign-in expired or was blocked: back to the sign-in screen.
  if (response.status === 401 && !path.startsWith("/auth/login")) setToken("");
  if (!response.ok) {
    const detail = await response.json().then((d) => d?.detail).catch(() => null);
    throw new ApiError(typeof detail === "string" ? detail : STRINGS[lang].serverError(response.status));
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export const apiBaseUrl = BASE_URL;

export const exportPath = (lang: string, customerId?: number) =>
  `/export/customers${customerId === undefined ? "" : `/${customerId}`}.xlsx?lang=${lang}`;

/** A plain link cannot carry the sign-in, so the file is fetched and then saved. */
export async function downloadFile(path: string): Promise<void> {
  const lang = storedLanguage();
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { "Accept-Language": lang, Authorization: `Bearer ${token()}` },
  }).catch(() => {
    throw new ApiError(STRINGS[lang].offlineError, true);
  });
  if (!response.ok) throw new ApiError(STRINGS[lang].serverError(response.status));
  const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "download.xlsx";
  const url = URL.createObjectURL(await response.blob());
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const api = {
  suppliers: () => request<Supplier[]>("/suppliers"),
  saveSupplier: (body: { name: string; phone: string; upi_id: string }, id?: number) =>
    request<Supplier>(id ? `/suppliers/${id}` : "/suppliers", id ? "PATCH" : "POST", body),
  purchases: () => request<Purchase[]>("/purchases"),
  checkStock: () => request<{ added: number }>("/purchases/check-stock", "POST"),
  changePurchase: (id: number, body: PurchaseChange) => request<Purchase>(`/purchases/${id}`, "PATCH", body),
  authStatus: () => request<{ needs_setup: boolean; shop_empty: boolean }>("/auth/status"),
  register: (body: { name: string; username: string; password: string; sample_data: boolean; as_worker?: boolean }) =>
    request<{ user: User; token: string | null }>("/auth/register", "POST", body),
  login: (body: { username: string; password: string }) =>
    request<{ user: User; token: string }>("/auth/login", "POST", body),
  me: () => request<User>("/auth/me"),
  logout: () => request<{ ok: boolean }>("/auth/logout", "POST"),
  users: () => request<User[]>("/users"),
  decide: (id: number, decision: "approve" | "employee" | "reject" | "disable") => request<User>(`/users/${id}/${decision}`, "POST"),
  dashboard: () => request<Dashboard>("/dashboard"),
  chat: (day?: string, userId?: number) => request<ChatLine[]>(day ? `/chat?day=${day}&user_id=${userId}` : "/chat"),
  chatDays: () => request<ChatDay[]>("/chat/days"),
  addChat: (line: ChatLine) => request<ChatLine>("/chat", "POST", line),
  notes: () => request<Note[]>("/notes"),
  addNote: (text: string) => request<Note>("/notes", "POST", { text }),
  finishNote: (id: number) => request<Note>(`/notes/${id}/done`, "POST"),
  activity: () => request<ActivityEntry[]>("/activity"),
  createItem: (body: ProductFields) => request<Item>("/items", "POST", body),
  updateItem: (id: number, body: ProductFields) => request<Item>(`/items/${id}`, "PATCH", body),
  importItems: (file: File, commit: boolean) => {
    const form = new FormData();
    form.append("file", file);
    form.append("commit", String(commit));
    return request<ImportResult>("/items/import", "POST", form);
  },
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
    customer_phone?: string;
    type: "udhaar" | "payment";
    amount: number;
    mode?: "cash" | "upi";
  }) => request<{ customer: Customer }>("/transactions", "POST", body),
  items: () => request<Item[]>("/items"),
  addBill: (body: { lines: { item_id: number; qty: number; unit: string }[]; mode: "cash" | "upi" | "credit"; customer_id?: number; customer_name?: string; customer_phone?: string }) =>
    request<{ total: number; customer_id: number | null; items: Item[] }>("/bills", "POST", body),
  addSale: (body: { item_id: number; qty: number; unit: string | null; mode: "cash" | "upi" | "credit"; customer_id?: number; customer_phone?: string; amount?: number }) =>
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
  health: () => request<{ reset_allowed: boolean; gemini_server_key: boolean }>("/health"),
};
