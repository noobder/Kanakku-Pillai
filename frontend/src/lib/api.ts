// Every backend call goes through this file.

import { geminiKey } from "./gemini";
import { setToken, token } from "./session";
import { languageInfo, storedLanguage, STRINGS } from "./i18n";
import { passFor, usedPass, type CodeSent } from "./otp";

/** Where the API is. Built for this computer (localhost), but opened from elsewhere - a phone that scanned the
 * shop's QR code, through a tunnel or the shop's own address - the same site forwards /api to it (nginx.conf). */
export function apiBase(configured = import.meta.env.VITE_API_URL ?? "http://localhost:8000", here: Location | undefined = globalThis.location): string {
  const base = configured.replace(/\/$/, "");
  const local = (host: string) => host === "localhost" || host === "127.0.0.1";
  if (here && /^https?:$/.test(here.protocol) && !local(here.hostname) && local(new URL(base).hostname)) return `${here.origin}/api`;
  return base;
}

const BASE_URL = apiBase();

export type IntentType =
   | "bill"
  | "add_credit" | "record_payment" | "check_balance" | "record_sale" | "stock_check"
  | "place_order" | "daily_summary" | "add_customer" | "edit_customer" | "add_supplier" | "supplier_bill" | "pay_supplier" | "question" | "give_discount" | "send_message" | "online_order" | "team_request" | "restock" | "pin" | "show" | "add_product" | "add_stock" | "set_stock" | "set_price" | "leave_note" | "open_page" | "confirm" | "cancel" | "unknown";

export type ParserName = "llm" | "rules";

export interface OrderLineIntent {
  item: string;
  qty: number;
  unit: string | null;
  item_id: number | null;
  price?: number | null; // add_product
  warn_below?: number | null; // add_product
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
  mode?: "cash" | "upi" | "credit" | null; // credit: supplier_bill paid later
  warn_below?: number | null; // add_product: warn when stock falls to this
  notify?: boolean | null;
  chart?: string | null;
  period?: string | null; // show: "YYYY-MM" or "YYYY-MM-DD/YYYY-MM-DD"
  candidates?: number[];
  step?: "accept" | "ready" | "hand_over" | "cancel" | "approve_admin" | "approve_worker" | "reject" | "approve" | "confirm" | "received" | "paid" | null; // online_order, team_request, restock
  order_no?: number | null; // online_order: the order's number, if said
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
  mode: "cash" | "upi" | "discount" | null;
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
  mode: "cash" | "upi" | "discount" | null;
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
  discounts_given?: number;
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
  item_ids: number[];
  owed: number; // what the shop owes them: goods bought minus money paid
}

export interface VendorEntry {
  id: number;
  type: "bill" | "payment";
  amount: number;
  mode: string | null;
  lines: { item_id: number | null; name: string; qty: number; unit: string; rate: number | null }[];
  note: string;
  purchase_id: number | null;
  user_name: string;
  created_at: string;
}

export interface VendorAccount extends Supplier {
  bought: number;
  paid: number;
  entries: VendorEntry[];
  products: { name: string; qty: number; unit: string; rupees: number; last_rate: number | null; last_date: string | null }[];
}

export interface CustomerEdit { when: string; by: string; old_name: string; name: string; old_phone: string; phone: string }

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

export interface Shop { shop_name: string; owner_name: string; owner_phone: string; bot_name: string; auto_bill: boolean; sms_auto: boolean; sms_by: string }
export interface MessageResult { sent: boolean; problem: string | null; text: string; channel: "sms"; link: string }
export interface Headline { headline: string; source: string; published: string }
export const CHARTS = ["sales_trend", "payment_split", "top_products", "slow_products", "top_credit", "credit_flow"] as const;
export type ChartName = (typeof CHARTS)[number];
export interface Analysis {
  days: number;
  headline: { sales: number; per_day: number; best_day: DaySales | null; outstanding: number; customers_owing: number; credit_share: number; profit_estimate: number | null };
  sales_trend: DaySales[];
  payment_split: { cash: number; upi: number; credit: number };
  top_products: { name: string; unit: string; qty: number; rupees: number; margin_rupees?: number }[];
  slow_products: { name: string; unit: string; sold: number; stock: number; stock_value: number }[];
  top_credit: { name: string; balance: number; days: number }[];
  credit_flow: { month: string; given: number; received: number; discount: number }[];
}
export const VIEWS = ["sales_by_month", "sales_by_day", "customers", "customer", "credit_by_month", "products", "product", "notes", "orders", "workers", "worker", "income_expense"] as const;
/** Views about one month: their subject is the month, shown as a date. */
export const MONTH_VIEWS: readonly string[] = ["credit_by_month", "income_expense"];
export type ViewName = (typeof VIEWS)[number] | "custom" | "analysis";
export interface ViewParams { customer?: string; item?: string; worker?: string; month?: string; from_date?: string; to_date?: string; spec?: string; question?: string; sql?: string; show?: string; title?: string }
/** What the screen agent decided for the owner's words. */
export interface ScreenAnswer { action: "show" | "custom" | "pin" | "none" | "analysis"; view: View | null; say: string; problem: string }
export type ViewRow = Record<string, string | number | boolean | null>;
/** Something the owner asked to see, worked out from the books by the backend. */
export interface View {
  view: ViewName;
  params: ViewParams;
  subject: string | null;
  phone: string;
  period: { from: string; to: string } | null;
  stats: { key: string; value: string | number; money: boolean; label?: string | null }[];
  chart: { type: "bar" | "line" | "area" | "pie"; x: string; series: string[]; stacked: boolean; rows?: number; data?: ViewRow[]; money?: boolean; name?: string; horizontal?: boolean; color?: string | null } | null;
  columns: { key: string; money?: boolean; private?: boolean; label?: string | null }[];
  rows: ViewRow[];
  answer?: string; // the data analyst's spoken answer
  sql?: string; // the analyst's query: how the figures were worked out
  parts?: ("stats" | "chart" | "table")[]; // what the owner asked to see; all of them if not said
}
export interface Pin {
  id: number;
  kind: "chart" | "note" | "news" | "text" | "view";
  ref: string;
  body: { text?: string; author?: string; date?: string; source?: string; params?: ViewParams; subject?: string | null };
  x: number;
  y: number;
  color: "yellow" | "pink" | "blue" | "green" | "white";
  by: string;
  created_at: string;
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

/** Sends the pass for a number checked with a code (see lib/otp), and forgets it once it was used. */
async function withPass<T>(phone: string | undefined, send: (token: string) => Promise<T>): Promise<T> {
  const token = passFor(phone);
  const result = await send(token);
  if (token) usedPass(phone);
  return result;
}

async function request<T>(path: string, method = "GET", body?: unknown, extra: Record<string, string> = {}): Promise<T> {
  const lang = storedLanguage();
  const headers: Record<string, string> = { "Accept-Language": lang, ...extra };
  if (token()) headers.Authorization = `Bearer ${token()}`;
  const form = body instanceof FormData || body instanceof Blob; // sent as they are
  if (body instanceof Blob) headers["Content-Type"] = "application/octet-stream";
  if (body !== undefined && !form) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : form ? (body as BodyInit) : JSON.stringify(body),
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

export interface OnlineOrderLine { item_id: number; name: string; qty: number; unit: string; rate: number; amount: number }
export interface OnlineOrder {
  id: number; name: string; phone: string; lines: OnlineOrderLine[]; total: number; pickup: boolean; address: string; note: string;
  status: "new" | "accepted" | "ready" | "completed" | "cancelled"; pay_mode: "cash" | "upi" | "credit" | null; reason: string;
  pay_choice: "cash" | "upi" | "credit" | null; paid: boolean; customer_id: number | null; came_from: string;
  handled_by: string; created_at: string; updated_at: string; count: number;
}
export interface Reminders {
  remind_amount: number; remind_days: number; remind_gap: number; remind_auto: boolean; sms_auto: boolean;
  due: { customer_id: number; name: string; balance: number; days: number; has_phone: boolean; last_reminded: string | null; why: "amount" | "days" }[];
}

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
  vendorAccount: (id: number) => request<VendorAccount>(`/suppliers/${id}/account`),
  addVendorBill: (id: number, body: { lines: { item_id?: number; name?: string; qty: number; unit?: string; rate?: number }[]; amount?: number; add_stock?: boolean; note?: string; paid?: "cash" | "upi" | "bank" }) =>
    request<VendorAccount>(`/suppliers/${id}/bills`, "POST", body),
  payVendor: (id: number, body: { amount: number; mode: "cash" | "upi" | "bank"; note?: string }) =>
    request<VendorAccount>(`/suppliers/${id}/payments`, "POST", body),
  saveSupplier: (body: { name: string; phone: string; upi_id: string; item_ids?: number[] }, id?: number) =>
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
  onlineOrders: (customerId?: number) => request<OnlineOrder[]>(customerId === undefined ? "/customer-orders" : `/customer-orders?customer_id=${customerId}`),
  onlineStep: (id: number, step: "accept" | "ready" | "cancel" | "complete", body?: { mode?: "cash" | "upi" | "credit"; reason?: string }) =>
    request<OnlineOrder>(`/customer-orders/${id}/${step}`, "POST", body ?? (step === "cancel" ? {} : undefined)),
  portalLink: () => request<{ url: string }>("/portal-link"),
  setPortalLink: (url: string) => request<{ url: string }>("/portal-link", "PUT", { url }),
  reminders: () => request<Reminders>("/reminders"),
  saveReminders: (body: { remind_amount: number; remind_days: number; remind_gap: number; remind_auto: boolean }) => request<Reminders>("/reminders/settings", "PUT", body),
  sendReminders: (customer_ids: number[] = []) =>
    request<{ results: { name: string; sent: boolean; problem: string | null; link?: string }[] }>("/reminders/send", "POST", { customer_ids }),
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
  addCustomer: (body: { name: string; phone: string }) =>
    withPass(body.phone, (phone_token) => request<Customer>("/customers", "POST", { ...body, phone_token })),
  editCustomer: (id: number, body: { name: string; phone: string }) =>
    withPass(body.phone, (phone_token) => request<Customer>(`/customers/${id}`, "PATCH", { ...body, phone_token })),
  customerEdits: (id: number) => request<CustomerEdit[]>(`/customers/${id}/edits`),
  otpSettings: () => request<{ required: boolean; sent_by: CodeSent["sent_by"] }>("/otp"),
  otpSend: (phone: string) => request<CodeSent>("/otp/send", "POST", { phone }),
  otpVerify: (phone: string, code: string) => request<{ token: string; phone: string }>("/otp/verify", "POST", { phone, code }),
  transactions: (customerId: number) => request<Transaction[]>(`/customers/${customerId}/transactions`),
  addTransaction: (body: {
    customer_id?: number;
    customer_name?: string;
    customer_phone?: string;
    type: "udhaar" | "payment";
    amount: number;
    mode?: "cash" | "upi" | "discount";
  }) => withPass(body.customer_phone, (phone_token) => request<{ customer: Customer }>("/transactions", "POST", { ...body, phone_token })),
  items: () => request<Item[]>("/items"),
  addBill: (body: { lines: { item_id: number; qty: number; unit: string }[]; mode: "cash" | "upi" | "credit"; customer_id?: number; customer_name?: string; customer_phone?: string }) =>
    withPass(body.customer_phone, (phone_token) => request<{ total: number; customer_id: number | null; items: Item[] }>("/bills", "POST", { ...body, phone_token })),
  addSale: (body: { item_id: number; qty: number; unit: string | null; mode: "cash" | "upi" | "credit"; customer_id?: number; customer_phone?: string; amount?: number }) =>
    withPass(body.customer_phone, (phone_token) => request<{ sale: { amount: number }; item: Item }>("/sales", "POST", { ...body, phone_token })),
  distributors: () => request<Distributor[]>("/distributors"),
  orders: () => request<Order[]>("/orders"),
  createOrders: (lines: { item_id: number; qty: number; unit: string | null }[]) =>
    request<Order[]>("/orders", "POST", { lines }),
  setOrderStatus: (id: number, status: Order["status"]) => request<Order>(`/orders/${id}`, "PATCH", { status }),
  today: () => request<TodaySummary>("/summary/today"),
  week: () => request<DaySales[]>("/summary/week"),
  simulateUpi: () => request<UpiResult>("/upi/simulate", "POST"),
  reset: () => request<{ ok: boolean }>("/reset", "POST"),
  shop: () => request<Shop>("/shop"),
  names: (lang: string) => request<{ forms: Record<string, string>; pending: boolean }>(`/names?lang=${lang}`),
  saveShop: (body: Omit<Shop, "sms_auto" | "sms_by">) => request<Shop>("/shop", "PUT", body),
  message: (customerId: number, kind: "balance" | "discount" | "statement" = "balance", amount = 0) =>
    request<MessageResult>(`/customers/${customerId}/message`, "POST", { kind, amount }),
  billMessage: (customerId: number, lines: { item_id: number; qty: number; unit: string; amount?: number }[], mode: "credit" | "cash" | "upi") =>
    request<MessageResult>(`/customers/${customerId}/message`, "POST", { kind: "bill", lines, mode }),
  analysis: () => request<Analysis>("/analysis"),
  news: (topic = "") => request<Headline[]>(`/news?topic=${encodeURIComponent(topic)}`),
  pins: () => request<Pin[]>("/pins"),
  view: (name: string, params: ViewParams = {}) => {
    const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
    return request<View>(`/views/${encodeURIComponent(name)}${query ? `?${query}` : ""}`);
  },
  screen: (body: { question?: string; previous?: { question: string; sql: string; show: string } } & ViewParams & { view?: string }) => request<ScreenAnswer>("/screen", "POST", body, keyHeader(geminiKey())),
  addPin: (body: { kind: Pin["kind"]; ref?: string; text?: string; source?: string; params?: ViewParams }) => request<Pin>("/pins", "POST", body),
  movePin: (id: number, body: { x?: number; y?: number; color?: string }) => request<Pin>(`/pins/${id}`, "PATCH", body),
  removePin: (id: number) => request<void>(`/pins/${id}`, "DELETE"),
  health: () => request<{ reset_allowed: boolean; gemini_server_key: boolean; wake_word?: boolean }>("/health"),
  /** A short burst of speech (16 kHz, 16-bit mono): was it "Kanakku"? `rest` is what was said after it. */
  wake: (pcm: Int16Array) => request<{ woke: boolean; heard: string; rest: string }>("/wake", "POST", new Blob([pcm.buffer as ArrayBuffer])),
};
