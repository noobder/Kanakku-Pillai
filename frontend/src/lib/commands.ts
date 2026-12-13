// Turns a parsed intent into what the app should say and do.

import { api, CHARTS, MONTH_VIEWS, VIEWS, type Intent, type Item, type Order, type Pin, type Supplier, type TodaySummary, type View, type ViewParams } from "./api";
import { inr, num } from "./format";
import { currentScreen } from "./screens";
import type { Strings } from "./i18n";

export interface Outcome {
  text: string;
  speech: string;
  orders?: Order[];
  link?: string; // an SMS (or WhatsApp to a supplier), ready to send, when it could not be sent by itself
}

export type Plan =
  | {
      kind: "confirm";
      text: string;
      speech: string;
      askMode: boolean; // sales: cash or UPI?
      needPhone?: boolean; // a mobile number must be given before saving
      checkPhone?: boolean; // a customer's number: checked with a one-time code before saving
      phone?: string;
      payMode?: "cash" | "upi"; // preselected
      tapOnly?: boolean; // money in hand: only the button saves, never a spoken word
      clearsBill?: boolean; // saving this settles the open bill
      editName?: string; // a new person: their name can be corrected on the card
      run: (mode: "cash" | "upi", phone?: string, name?: string) => Promise<Outcome>;
    }
  | ({ kind: "answer"; page?: string; show?: View; choices?: { label: string; intent: Intent }[] } & Outcome)
  | { kind: "unknown"; reply?: string };

const answer = (text: string, speech = text): Plan => ({ kind: "answer", text, speech });
/** A confirm card with something more set on it, such as the payment mode chosen beforehand. */
const withCard = (plan: Plan, extra: Partial<Extract<Plan, { kind: "confirm" }>>): Plan => (plan.kind === "confirm" ? { ...plan, ...extra } : plan);
const CHART_VIEW: Record<string, string> = {
  sales_trend: "sales_by_day", payment_split: "sales_by_month", top_products: "products", slow_products: "products",
  top_credit: "customers", credit_flow: "credit_by_month",
};

const summaryValues = (s: TodaySummary, money: (n: number) => string) => ({
  total: money(s.total_sales),
  cash: money(s.cash),
  upi: money(s.upi),
  credit: money(s.credit),
  collected: money(s.payments_collected),
  outstanding: money(s.total_outstanding),
});

/** Money as it should be read aloud. */
const spokenIn = (t: Strings) => (n: number) => t.rupees(Math.round(n));

export const summarySpeech = (s: TodaySummary, t: Strings) => t.summarySpeech(summaryValues(s, spokenIn(t)));

const COUNTED = ["packet", "piece"];

/** Quantity in the item's own stock unit, or null if it is not sold that way (mirrors the backend). */
export function stockUnits(item: Item, qty: number, unit: string): number | null {
  if (unit === item.unit || (COUNTED.includes(unit) && COUNTED.includes(item.unit))) return qty;
  if (unit === "case") return qty * item.case_size;
  if (unit === "dozen" && COUNTED.includes(item.unit)) return qty * 12;
  if (unit === "g" && item.unit === "kg") return qty / 1000;
  return null;
}

export const unitName = (t: Strings, unit: string) => t.units[unit] ?? unit;
const quantity = (t: Strings, qty: number, unit: string) => `${num(qty)} ${unitName(t, unit)}`;
const wrongUnit = (t: Strings, item: Item, unit: string) =>
  t.wrongUnit(item.name, unitName(t, item.unit), unitName(t, unit));

/** An SMS written by the server from a fixed template: sent by itself, or opened ready to send. */
async function tell(t: Strings, customerId: number, name: string, kind: "balance" | "discount" | "statement" = "balance", amount = 0) {
  try {
    const result = await api.message(customerId, kind, amount);
    if (result.sent) return { text: t.msg.sent(name) };
    return { text: result.problem ? `${result.problem}. ${t.msg.ready(name)}` : t.msg.ready(name), link: result.link };
  } catch (reason) {
    return { text: (reason as Error).message };
  }
}

const nameKey = (name: string) => name.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();

/** The saved salesperson meant by a spoken name: the same name, else the same first name, else one inside the other. */
export function findSupplier(suppliers: Supplier[], name: string, exact = false): Supplier | undefined {
  const key = nameKey(name);
  const same = suppliers.find((s) => nameKey(s.name) === key);
  if (same || exact || !key) return same;
  const first = suppliers.filter((s) => nameKey(s.name).split(" ")[0] === key.split(" ")[0]);
  if (first.length === 1) return first[0];
  const inside = suppliers.filter((s) => nameKey(s.name).includes(key) || key.includes(nameKey(s.name)));
  return inside.length === 1 ? inside[0] : undefined;
}

/** After a sale to a known customer: their bill by SMS, if the owner left that on. Sent by itself when an
 * SMS service (or the phone simulator) is set up; otherwise the messages app opens with the bill ready to send. Never fails the sale. */
export async function sendBill(t: Strings, customerId: number, lines: { item_id: number; qty: number; unit: string; amount?: number }[], mode: "credit" | "cash" | "upi"): Promise<{ text: string; link?: string }> {
  try {
    const [shop, people] = await Promise.all([api.shop(), api.customers()]);
    const person = people.find((c) => c.id === customerId);
    if (!shop.auto_bill || !person?.phone) return { text: "" };
    const result = await api.billMessage(customerId, lines, mode);
    if (result.sent) return { text: t.billMsg.sent(person.name) };
    return { text: result.problem ? `${result.problem}. ${t.billMsg.ready(person.name)}` : t.billMsg.ready(person.name), link: result.link };
  } catch {
    return { text: "" };
  }
}

export async function planFor(intent: Intent, t: Strings): Promise<Plan> {
  const spoken = spokenIn(t);
  const confirmPlan = (
    question: (money: (n: number) => string) => string,
    run: (mode: "cash" | "upi", phone?: string, name?: string) => Promise<Outcome>,
    askMode = false,
    needPhone = false,
    editName?: string,
  ): Plan => ({ kind: "confirm", text: question(inr), speech: question(spoken), askMode, needPhone, checkPhone: needPhone, phone: intent.phone ?? "", editName, run });

  // A customer's new number (or name): checked with a code on the card, then saved over the old (kept on file).
  const changeDetails = (current: { id: number; name: string }, question: string, name: string): Plan => ({
    kind: "confirm", text: question, speech: question, askMode: false, needPhone: true, checkPhone: true,
    phone: intent.phone ?? "", editName: name,
    run: async (_mode, phone, edited) => {
      const saved = await api.editCustomer(current.id, { name: (edited || name).trim(), phone: phone ?? "" });
      return { text: t.cust.saved(saved.name), speech: t.cust.saved(saved.name) };
    },
  });

  // Two people with the same name: never guess, show their numbers and ask.
  if (intent.candidates?.length) {
    const people = (await api.customers()).filter((c) => intent.candidates!.includes(c.id));
    const label = (c: (typeof people)[number]) => `${c.name} · ${c.phone ? `••${c.phone.slice(-4)}` : t.dup.noNumber} · ${inr(c.balance)}`;
    const text = t.dup.which(intent.customer ?? "");
    return {
      kind: "answer",
      text,
      speech: `${text} ${t.dup.lookScreen}`, // the numbers are shown, never read aloud
      choices: people.map((c) => ({ label: label(c), intent: { ...intent, customer: c.name, customer_id: c.id, candidates: [] } })),
    };
  }

  switch (intent.type) {
    case "add_credit":
    case "record_payment": {
      const credit = intent.type === "add_credit";
      const { customer, customer_id } = intent;
      if (!customer) return answer(t.whoseAccount);
      let amount = intent.amount;
      let goods: { item: Item; units: number; total: number } | undefined;
      if (credit && intent.item_id && intent.qty) {
        const item = (await api.items()).find((i) => i.id === intent.item_id);
        if (item) {
          const units = stockUnits(item, intent.qty, intent.unit ?? item.unit);
          if (units === null) return answer(wrongUnit(t, item, intent.unit ?? item.unit));
          goods = { item, units, total: amount || units * item.price };
          amount = goods.total;
        }
      }
      if (!amount || amount <= 0) return answer(t.howMuch);
      if (!credit && !customer_id) return answer(t.noKhata(customer));

      const known = customer_id ? (await api.customers()).find((c) => c.id === customer_id) : undefined;
      const needPhone = credit && !known?.phone;

      // Goods on credit: the stock goes down too.
      if (credit && goods) {
        const { item, units, total } = goods;
        const what = `${quantity(t, intent.qty!, intent.unit ?? item.unit)} ${item.name}`;
        return confirmPlan(
          (money) => `${customer_id ? "" : t.newKhata}${t.dup.askGoods(what, customer, money(total))}`,
          async (_mode, phone, edited) => {
            const id = customer_id ?? (await api.addCustomer({ name: edited || customer, phone: phone ?? "" })).id;
            const result = await api.addSale({ item_id: item.id, qty: units, unit: item.unit, mode: "credit", customer_id: id, customer_phone: phone, amount: total });
            const now = (await api.customers()).find((c) => c.id === id)!;
            const left = `${quantity(t, result.item.qty, item.unit)} ${item.name}`;
            const sent = await sendBill(t, id, [{ item_id: item.id, qty: units, unit: item.unit, amount: total }], "credit");
            return { text: `${t.doneBalance(now.name, inr(now.balance))} ${t.dup.left(left)} ${sent.text}`.trim(), speech: t.doneBalance(now.name, spoken(now.balance)), link: sent.link };
          },
          false,
          needPhone,
          customer_id ? undefined : customer,
        );
      }

      return confirmPlan(
        (money) =>
          credit
            ? `${customer_id ? "" : t.newKhata}${t.askUdhaar(customer, money(amount!))}`
            : t.askPayment(customer, money(amount!)),
        async (_mode, phone, edited) => {
          const result = await api.addTransaction({
            ...(customer_id ? { customer_id } : { customer_name: edited || customer }),
            customer_phone: phone,
            type: credit ? "udhaar" : "payment",
            amount: amount!,
          });
          const { name, balance } = result.customer;
          return { text: t.doneBalance(name, inr(balance)), speech: t.doneBalance(name, spoken(balance)) };
        },
        false,
        needPhone,
        credit && !customer_id ? customer : undefined,
      );
    }

    case "check_balance": {
      if (!intent.customer_id) {
        return answer(intent.customer ? t.noKhata(intent.customer) : t.whoseBalance);
      }
      const customer = (await api.customers()).find((c) => c.id === intent.customer_id);
      if (!customer) return answer(t.whoseBalance);
      const line = (money: (n: number) => string) =>
        customer.balance > 0
          ? t.owes(customer.name, money(customer.balance))
          : customer.balance < 0
            ? t.advance(customer.name, money(-customer.balance))
            : t.owesNothing(customer.name);
      return answer(line(inr), line(spoken));
    }

    case "record_sale": {
      if (!intent.item_id) return answer(t.itemMissing);
      const item = (await api.items()).find((i) => i.id === intent.item_id);
      if (!item) return answer(t.itemMissing);
      const qty = intent.qty ?? 1;
      const unit = intent.unit ?? item.unit;
      const units = stockUnits(item, qty, unit);
      if (units === null) return answer(wrongUnit(t, item, unit));
      const total = units * item.price;
      return confirmPlan(
        (money) => t.askSale(`${quantity(t, qty, unit)} ${item.name}`, money(total)),
        async (mode) => {
          const result = await api.addSale({ item_id: item.id, qty, unit, mode });
          const left = `${quantity(t, result.item.qty, result.item.unit)} ${item.name}`;
          // Said at once, so a product never runs out unnoticed.
          const warning = result.item.qty <= 0 ? ` ${t.nowSoldOut(item.name)}` : result.item.low_stock ? ` ${t.nowLow(item.name)}` : "";
          return {
            text: t.saleDone(mode === "upi" ? t.upi : t.cash, left) + warning,
            speech: t.saleDoneSpeech(left) + warning,
          };
        },
        true,
      );
    }

    case "stock_check": {
      const item = intent.item_id ? (await api.items()).find((i) => i.id === intent.item_id) : undefined;
      if (!item) return answer(t.itemMissing);
      const days = item.days_left === null ? "" : t.daysLeft(num(item.days_left));
      const low = item.low_stock ? t.lowStockAdvice : "";
      return answer(`${t.stockLeft(item.name, quantity(t, item.qty, item.unit))}${days}${low}`);
    }

    case "place_order": {
      const lines = intent.items.filter((line) => line.item_id !== null);
      if (!lines.length) return answer(t.whatToOrder);
      const [items, distributors] = await Promise.all([api.items(), api.distributors()]);
      for (const line of lines) {
        const item = items.find((i) => i.id === line.item_id);
        if (item && line.unit && stockUnits(item, line.qty, line.unit) === null) {
          return answer(wrongUnit(t, item, line.unit));
        }
      }
      const described = lines
        .map((l) => `${num(l.qty)} ${l.unit ? unitName(t, l.unit) : ""} ${l.item}`)
        .join(` ${t.and} `);
      const suppliers = [
        ...new Set(
          lines.map((l) => {
            const distributorId = items.find((i) => i.id === l.item_id)?.distributor_id;
            return distributors.find((d) => d.id === distributorId)?.name;
          }),
        ),
      ].join(` ${t.and} `);
      const missing = intent.items.filter((l) => l.item_id === null).map((l) => l.item);
      const note = missing.length ? t.notInList(missing.join(", ")) : "";
      return confirmPlan(
        () => `${t.askOrder(suppliers, described)}${note}`,
        async () => {
          const orders = await api.createOrders(
            lines.map((l) => ({ item_id: l.item_id as number, qty: l.qty, unit: l.unit })),
          );
          return { text: t.orderDone, speech: t.orderDone, orders };
        },
      );
    }

    case "daily_summary": {
      const s = await api.today();
      return answer(t.summaryText(summaryValues(s, inr)), summarySpeech(s, t));
    }

    case "set_price":
    case "add_stock":
    case "set_stock": {
      const item = intent.item_id ? (await api.items()).find((i) => i.id === intent.item_id) : undefined;
      if (!item) return answer(t.itemMissing);
      const done = (updated: Item): Outcome => {
        const text = t.productSaved(updated.name, quantity(t, updated.qty, updated.unit), inr(updated.price));
        return { text, speech: t.productSaved(updated.name, quantity(t, updated.qty, updated.unit), spoken(updated.price)) };
      };
      if (intent.type === "set_price") {
        const price = intent.price ?? intent.amount;
        if (!price) return answer(t.howMuch);
        return confirmPlan(
          (money) => t.askPrice(item.name, money(item.price), money(price)),
          async () => done(await api.updateItem(item.id, { price })),
        );
      }
      if (intent.qty === null) return answer(t.howMany);
      const unit = intent.unit ?? item.unit;
      const units = stockUnits(item, intent.qty, unit);
      if (units === null) return answer(wrongUnit(t, item, unit));
      const adding = intent.type === "add_stock";
      const after = adding ? item.qty + units : units;
      return confirmPlan(
        () =>
          (adding ? t.askAddStock : t.askSetStock)(
            item.name,
            quantity(t, adding ? units : item.qty, item.unit),
            quantity(t, after, item.unit),
          ),
        async () => done(await api.updateItem(item.id, adding ? { add_qty: units } : { qty: units })),
      );
    }

    case "add_product": {
      // One product, or several said together: one card, one yes for all of them.
      const many = intent.items.length > 0;
      const wanted = many
        ? intent.items.map((line) => ({ name: line.item, item_id: line.item_id, price: line.price ?? null, qty: line.qty ?? 0, unit: line.unit, warn: line.warn_below ?? intent.warn_below ?? null }))
        : intent.item ? [{ name: intent.item, item_id: intent.item_id, price: intent.price ?? intent.amount, qty: intent.qty ?? 0, unit: intent.unit, warn: intent.warn_below ?? null }] : [];
      if (!wanted.length) return answer(t.whatProduct);
      const existing = wanted.find((p) => p.item_id);
      if (existing) return answer(t.productExists(existing.name));
      const priceless = wanted.find((p) => !p.price);
      if (priceless) return answer(many ? t.howMuchFor(priceless.name) : t.howMuch);
      // The AI asks the owner when to warn about low stock; typed rules (no AI) leave it off.
      const noWarn = wanted.filter((p) => p.warn === null).map((p) => p.name);
      if (noWarn.length && intent.parser === "llm") return answer(t.askWarn(noWarn.join(", ")));
      const products = wanted.map((p) => ({ ...p, price: p.price!, warn: p.warn ?? 0, unit: p.unit && p.unit !== "case" && p.unit !== "dozen" ? p.unit : "piece" }));
      const line = (p: (typeof products)[number], money: (n: number) => string) =>
        `${p.name}, ${money(p.price)}, ${quantity(t, p.qty, p.unit)}${p.warn ? t.warnBelow(quantity(t, p.warn, p.unit)) : ""}`;
      return confirmPlan(
        (money) => (products.length === 1
          ? t.askNewProduct(products[0].name, money(products[0].price), quantity(t, products[0].qty, products[0].unit)) + (products[0].warn ? t.warnBelow(quantity(t, products[0].warn, products[0].unit)) : "")
          : t.askNewProducts(products.length, products.map((p) => line(p, money)).join("; "))),
        async () => {
          const saved: Item[] = [];
          for (const p of products) {
            saved.push(await api.createItem({ name: p.name, price: p.price, qty: p.qty, unit: p.unit, reorder_level: p.warn }));
          }
          const text = saved.length === 1
            ? t.productSaved(saved[0].name, quantity(t, saved[0].qty, saved[0].unit), inr(saved[0].price))
            : t.productsSaved(saved.length, saved.map((i) => `${i.name} (${quantity(t, i.qty, i.unit)}, ${inr(i.price)})`).join(", "));
          return { text, speech: text };
        },
      );
    }

    case "leave_note": {
      const text = intent.note;
      if (!text) return answer(t.notes.whatNote);
      return confirmPlan(
        () => t.notes.ask(text),
        async () => {
          await api.addNote(text);
          return { text: t.notes.sent, speech: t.notes.sent };
        },
      );
    }

    case "show": {
      // The screen agent (backend, LangGraph) reads the owner's own words; the parser's guess is a hint.
      const name = intent.chart ?? "";
      const params: ViewParams = { customer: intent.customer ?? undefined, item: intent.item ?? undefined };
      const period = intent.period ?? "";
      if (/^\d{4}-\d{2}$/.test(period)) params.month = period;
      else if (period.includes("/")) [params.from_date, params.to_date] = period.split("/");
      let view: View;
      try {
        const shown = await api.screen({ question: intent.note ?? "", ...((VIEWS as readonly string[]).includes(name) ? { view: name } : {}), ...params });
        if (!shown.view) return answer(t.views.problem[shown.problem] ?? (shown.problem || t.views.nothing));
        view = shown.view;
      } catch (reason) {
        const message = (reason as Error).message;
        return answer(t.views.problem[message] ?? message);
      }
      // Say only the headline figure: the rest is on the screen, and phone numbers are never spoken.
      const first = view.stats.find((s) => s.money) ?? view.stats[0];
      const figure = first ? ` ${t.views.label[first.key] ?? first.key}: ${first.money && typeof first.value === "number" ? inr(first.value) : first.value}.` : "";
      const title = view.view === "custom" || view.view === "analysis" ? `${view.subject}.` : `${t.views.title[view.view] ?? view.view}${view.subject && !MONTH_VIEWS.includes(view.view) ? `, ${view.subject}` : ""}.`;
      if (view.answer) return { kind: "answer", text: view.answer, speech: view.answer, page: "board", show: view }; // the analyst's own answer
      return { kind: "answer", text: `${title}${figure}`, speech: `${t.views.showing} ${title}${figure}`, page: "board", show: view };
    }

    case "open_page":
      return intent.page ? { kind: "answer", text: t.notes.opening, speech: t.notes.opening, page: intent.page } : { kind: "unknown" };

    case "give_discount": {
      if (!intent.customer) return answer(t.whoseAccount);
      if (!intent.customer_id) return answer(t.noKhata(intent.customer));
      const amount = intent.amount;
      if (!amount || amount <= 0) return answer(t.howMuch);
      const customer = (await api.customers()).find((c) => c.id === intent.customer_id);
      if (!customer) return answer(t.whoseAccount);
      const owes = Math.max(customer.balance, 0);
      if (amount > owes) return answer(t.discount.tooBig(customer.name, inr(owes)), t.discount.tooBig(customer.name, spoken(owes)));
      const notify = Boolean(intent.notify);
      return confirmPlan(
        (money) => t.discount.ask(customer.name, money(amount), money(owes - amount)) + (notify ? t.discount.tell : ""),
        async () => {
          const { name, balance } = (await api.addTransaction({ customer_id: customer.id, type: "payment", mode: "discount", amount })).customer;
          const told = notify ? await tell(t, customer.id, name, "discount", amount) : undefined;
          const after = told ? ` ${told.text}` : "";
          return { text: t.discount.done(name, inr(balance)) + after, speech: t.discount.done(name, spoken(balance)) + after, link: told?.link };
        },
      );
    }

    case "send_message": {
      if (!intent.customer) return answer(t.whoseAccount);
      if (!intent.customer_id) return answer(t.noKhata(intent.customer));
      const id = intent.customer_id;
      const name = intent.customer;
      const statement = intent.note?.trim().toLowerCase() === "purchases";
      return confirmPlan(
        () => (statement ? t.msg.askStatement(name) : t.msg.ask(name)),
        async () => {
          const told = await tell(t, id, name, statement ? "statement" : "balance");
          return { text: told.text, speech: told.text, link: told.link };
        },
      );
    }

    case "team_request": {
      // People who signed up and wait for the owner: let them in as a worker or admin, or reject them.
      const step = intent.step === "approve_admin" || intent.step === "reject" ? intent.step : "approve_worker";
      let waiting;
      try {
        waiting = (await api.users()).filter((u) => u.status === "pending");
      } catch {
        return answer(t.decideCmd.ownerOnly);
      }
      if (!waiting.length) return answer(t.decideCmd.noRequests);
      const wanted = (intent.customer ?? "").trim().toLowerCase();
      const chosen = intent.customer === "all" || (!wanted && waiting.length === 1) ? waiting
        : waiting.filter((u) => u.name.toLowerCase().includes(wanted) || wanted.includes(u.name.toLowerCase()) || u.username.toLowerCase() === wanted);
      if (!chosen.length) return answer(t.decideCmd.whoJoin(waiting.map((u) => u.name).join(", ")));
      const names = chosen.map((u) => u.name).join(", ");
      return confirmPlan(
        () => (step === "reject" ? t.decideCmd.reject(names) : t.decideCmd.join(names, t.decideCmd.roles[step])),
        async () => {
          for (const u of chosen) await api.decide(u.id, step === "reject" ? "reject" : step === "approve_admin" ? "approve" : "employee");
          const text = step === "reject" ? t.decideCmd.rejected(names) : t.decideCmd.joined(names);
          return { text, speech: text };
        },
      );
    }

    case "restock": {
      // A restock order to a supplier, moved one step: approve, confirm, received, paid or cancel.
      const step = (["approve", "confirm", "received", "paid", "cancel"] as const).find((s) => s === intent.step) ?? "approve";
      const from = { approve: ["draft", "rates"], confirm: ["approved"], received: ["confirmed"], paid: ["confirmed", "received"], cancel: ["draft", "rates", "approved", "confirmed"] }[step];
      const open = (await api.purchases()).filter((p) => from.includes(p.status) && !(step === "paid" && p.paid));
      const wanted = (intent.customer ?? "").trim().toLowerCase();
      const found = intent.order_no ? open.filter((p) => p.id === intent.order_no)
        : wanted ? open.filter((p) => p.supplier.name.toLowerCase().includes(wanted) || wanted.includes(p.supplier.name.toLowerCase())) : open;
      if (!found.length) return answer(t.decideCmd.noRestock);
      const what = (p: (typeof found)[number], money: (n: number) => string) => `#${p.id} (${p.supplier.name}, ${money(p.total)})`;
      if (found.length > 1) return answer(t.decideCmd.whichRestock(found.map((p) => what(p, inr)).join("; ")), t.decideCmd.whichRestock(found.map((p) => what(p, spoken)).join("; ")));
      const order = found[0];
      const label = t.decideCmd.restockSteps[step];
      return confirmPlan((money) => t.decideCmd.restock(what(order, money), label), async () => {
        const status = { approve: "approved", confirm: "confirmed", received: "received", cancel: "cancelled" } as const;
        await api.changePurchase(order.id, step === "paid" ? { paid: true } : { status: status[step] });
        const text = t.decideCmd.restockDone(order.id, label);
        return { text, speech: text };
      });
    }

    case "online_order": {
      // An order a customer placed from their phone: accept, packed (ready), hand over, or cancel. Always confirmed first.
      const step = intent.step === "ready" || intent.step === "hand_over" || intent.step === "cancel" ? intent.step : "accept";
      const allowed = { accept: ["new"], ready: ["accepted"], hand_over: ["accepted", "ready"], cancel: ["new", "accepted", "ready"] }[step];
      const open = (await api.onlineOrders()).filter((o) => allowed.includes(o.status)).sort((a, b) => a.id - b.id);
      const everyone = intent.customer === "all";
      const wanted = (intent.customer ?? "").trim().toLowerCase();
      const found = intent.order_no ? open.filter((o) => o.id === intent.order_no)
        : everyone || !wanted ? open
          : open.filter((o) => (intent.customer_id && o.customer_id === intent.customer_id) || o.name.toLowerCase().includes(wanted) || wanted.includes(o.name.toLowerCase()));
      if (!found.length) return answer(t.onlineCmd.none);
      const what = (o: (typeof found)[number], money: (n: number) => string) =>
        t.onlineCmd.what(o.id, o.name, o.lines.map((l) => `${l.name} ${num(l.qty)}`).join(", "), money(o.total));
      if (step === "accept" && everyone && found.length > 1) {
        const total = found.reduce((sum, o) => sum + o.total, 0);
        return confirmPlan((money) => t.onlineCmd.acceptAll(found.length, money(total)), async () => {
          for (const o of found) await api.onlineStep(o.id, "accept");
          const text = t.onlineCmd.accepted(found.map((o) => `#${o.id}`).join(", "));
          return { text, speech: text };
        });
      }
      if (found.length > 1) return answer(t.onlineCmd.which(found.map((o) => what(o, inr)).join("; ")), t.onlineCmd.which(found.map((o) => what(o, spoken)).join("; ")));
      const order = found[0];
      if (step === "accept") {
        return confirmPlan((money) => t.onlineCmd.accept(what(order, money)), async () => {
          await api.onlineStep(order.id, "accept");
          const text = t.onlineCmd.accepted(`#${order.id}`);
          return { text, speech: text };
        });
      }
      if (step === "ready") {
        return confirmPlan((money) => t.onlineCmd.ready(what(order, money)), async () => {
          await api.onlineStep(order.id, "ready");
          return { text: t.onlineCmd.readyDone(order.id), speech: t.onlineCmd.readyDone(order.id) };
        });
      }
      if (step === "cancel") {
        if (order.paid) return answer(t.onlineCmd.paidCant(order.id));
        return confirmPlan((money) => t.onlineCmd.cancel(what(order, money)), async () => {
          await api.onlineStep(order.id, "cancel", { reason: intent.note ?? "" });
          return { text: t.onlineCmd.cancelled(order.id), speech: t.onlineCmd.cancelled(order.id) };
        });
      }
      // hand over: already paid on the phone, or the way the customer chose / the owner said, or asked on the card
      const known = order.paid ? order.pay_mode : intent.mode ?? order.pay_choice;
      const how = known ? t.onlineCmd.paidAs(t.online.paid[known]) : t.onlineCmd.howPaid;
      return confirmPlan((money) => t.onlineCmd.handOver(what(order, money), how), async (mode) => {
        const paidWith = order.paid ? order.pay_mode! : known ?? mode;
        await api.onlineStep(order.id, "complete", order.paid ? {} : { mode: paidWith });
        const text = t.onlineCmd.handedOver(order.id, t.online.paid[paidWith]);
        return { text, speech: text };
      }, !known);
    }

    case "pin": {
      const chart = intent.chart ?? "";
      const pins: Pin[] = [];
      try {
        if (chart === "screen") {
          const shown = currentScreen();
          if (!shown) return answer(t.views.nothingToPin);
          pins.push(await api.addPin({ kind: "view", ref: shown.view, params: shown.params }));
          const done = t.views.pinnedVoice;
          return { kind: "answer", text: done, speech: done, page: "board" };
        }
        if ((CHARTS as readonly string[]).includes(chart)) {
          // The board is one screen now: a ready chart is pinned as the view that shows the same thing.
          const view = CHART_VIEW[chart];
          const shown = await api.view(view);
          pins.push(await api.addPin({ kind: "view", ref: view, params: {} }));
          const done = t.board.pinnedVoice(t.board.charts[chart] ?? chart);
          return { kind: "answer", text: done, speech: done, page: "board", show: shown };
        } else if (chart === "news") {
          const found = (await api.news(intent.note ?? "")).slice(0, 3);
          if (!found.length) return answer(t.board.noNews);
          for (const item of found) pins.push(await api.addPin({ kind: "news", text: item.headline, source: item.source }));
        } else if (chart === "note") {
          const notes = await api.notes();
          const latest = notes.find((n) => !n.done) ?? notes[0];
          if (!latest) return answer(t.notes.none);
          pins.push(await api.addPin({ kind: "note", ref: String(latest.id) }));
        } else if (chart === "text") {
          if (!intent.note) return answer(t.notes.whatNote);
          pins.push(await api.addPin({ kind: "text", text: intent.note }));
        } else return { kind: "answer", text: t.board.intro, speech: t.board.intro, page: "board" };
      } catch (reason) {
        return answer((reason as Error).message);
      }
      const done = t.board.pinnedVoice(t.board.charts[chart] ?? chart);
      return { kind: "answer", text: done, speech: done, page: "board" };
    }

    case "question":
      return intent.reply ? answer(intent.reply) : { kind: "unknown" };

    case "edit_customer": {
      const current = intent.customer_id ? (await api.customers()).find((c) => c.id === intent.customer_id) : undefined;
      if (!current) return answer(t.whoseAccount);
      return changeDetails(current, t.cust.askEdit(current.name, intent.phone ?? ""), intent.note?.trim() || current.name);
    }

    case "add_customer": {
      const name = intent.customer;
      if (!name) return answer(t.whoseAccount);
      // The same person already has an account but no number: add the number to it, never a second account.
      const numberless = (await api.customers()).find((c) => !c.phone && c.name.trim().toLowerCase() === name.trim().toLowerCase());
      if (numberless) return changeDetails(numberless, t.cust.askAddNumber(numberless.name), numberless.name);
      return confirmPlan(
        () => `${t.askAddCustomer(name)} ${t.addCheck}`,
        async (_mode, phone, edited) => {
          const customer = await api.addCustomer({ name: edited || name, phone: phone ?? "" });
          return { text: t.customerAdded(customer.name), speech: t.customerAdded(customer.name) };
        },
        false,
        true,
        name,
      );
    }

    case "add_supplier": {
      const name = intent.customer;
      if (!name) return answer(t.restock.whoSales);
      const goods = intent.items.filter((line) => line.item_id !== null);
      const listed = goods.map((line) => line.item).join(", ");
      const missing = intent.items.filter((line) => line.item_id === null).map((line) => line.item);
      const notListed = missing.length ? t.notInList(missing.join(", ")) : "";
      // Already saved: the products are added to what they supply, instead of failing on the same name.
      const saved = findSupplier(await api.suppliers(), name, true);
      if (saved) {
        const extra = goods.filter((line) => !saved.item_ids.includes(line.item_id as number));
        if (!extra.length) return answer(`${t.vendor.alreadyHas(saved.name, saved.items.join(", ") || "-")}${notListed}`);
        const adding = extra.map((line) => line.item).join(", ");
        return {
          kind: "confirm", askMode: false, text: t.vendor.askMore(saved.name, adding) + notListed, speech: t.vendor.askMore(saved.name, adding) + notListed,
          run: async () => {
            const after = await api.saveSupplier({ name: saved.name, phone: saved.phone, upi_id: saved.upi_id, item_ids: [...saved.item_ids, ...extra.map((line) => line.item_id as number)] }, saved.id);
            const text = t.vendor.moreSaved(after.name, after.items.join(", "));
            return { text, speech: text };
          },
        };
      }
      return withCard(confirmPlan(
        () => t.restock.askSupplier(name, listed) + (missing.length ? t.notInList(missing.join(", ")) : ""),
        async (_mode, phone, edited) => {
          const added = await api.saveSupplier({ name: edited || name, phone: phone ?? "", upi_id: "", item_ids: goods.map((line) => line.item_id as number) });
          const text = added.items.length ? t.vendor.moreSaved(added.name, added.items.join(", ")) : t.restock.supplierSaved(added.name);
          return { text, speech: text };
        },
        false,
        true,
        name,
      ), { checkPhone: false }); // a salesperson's number is not a customer's: no code
    }

    case "supplier_bill":
    case "pay_supplier": {
      const name = intent.customer;
      if (!name) return answer(t.restock.whoSales);
      const vendor = findSupplier(await api.suppliers(), name);
      if (!vendor) return answer(t.vendor.noVendor(name));
      if (intent.type === "pay_supplier") {
        const amount = intent.amount;
        if (!amount) return answer(t.howMuch);
        if (amount > vendor.owed + 0.001) return answer(t.vendor.payTooBig(vendor.name, inr(Math.max(vendor.owed, 0))));
        return withCard(
          confirmPlan(
            (money) => t.vendor.askPay(vendor.name, money(amount), money(vendor.owed - amount)),
            async (mode) => {
              const after = await api.payVendor(vendor.id, { amount, mode });
              return { text: t.vendor.paid2(after.name, inr(after.owed)), speech: t.vendor.paid2(after.name, spoken(after.owed)) };
            },
            true,
          ),
          { payMode: intent.mode === "upi" ? "upi" : "cash" },
        );
      }
      const goods = intent.items.filter((line) => line.item_id !== null);
      const what = intent.items.map((line) => `${quantity(t, line.qty, line.unit ?? "piece")} ${line.item}`).join(", ");
      const amount = intent.amount;
      if (!amount) return answer(t.vendor.howMuchBill(vendor.name));
      // Every time goods come in: paid now, or on credit? Asked, never assumed.
      const paid = intent.mode === "cash" || intent.mode === "upi" ? intent.mode : null;
      if (!paid && intent.mode !== "credit" && intent.parser === "llm") return answer(t.vendor.paidOrCredit(vendor.name));
      return confirmPlan(
        (money) => (paid ? t.vendor.askBillPaid(vendor.name, what || "-", money(amount), paid === "upi" ? "UPI" : t.vendor.cash) : t.vendor.askBill(vendor.name, what || "-", money(amount))) + (goods.length ? t.vendor.stockUp : ""),
        async () => {
          const lines = intent.items.map((line) => (line.item_id ? { item_id: line.item_id, qty: line.qty, unit: line.unit ?? undefined } : { name: line.item, qty: line.qty, unit: line.unit ?? undefined }));
          const after = await api.addVendorBill(vendor.id, { lines, amount, add_stock: true, ...(paid ? { paid } : {}) });
          const done = (money: string) => (paid ? t.vendor.billPaidSaved(after.name, money) : t.vendor.billSaved(after.name, money));
          return { text: done(inr(after.owed)), speech: done(spoken(after.owed)) };
        },
      );
    }

    default:
      return intent.reply ? { kind: "unknown", reply: intent.reply } : { kind: "unknown" };
  }
}

// Handled on the device so "haan" / "nahi" is instant and needs no server round trip. A reply made only of yes
// words ("ok yes", "sari sari", "ஓகே சரி") is a yes.
const YES_WORDS = new Set(["haan", "haa", "ha", "han", "haanji", "ji", "yes", "yeah", "yep", "ya", "ok", "okay", "okey", "k", "confirm", "sure", "fine",
  "done", "correct", "right", "proceed", "save", "theek", "thik", "hai", "sahi", "pakka", "bilkul", "chalega", "kar", "do", "karo", "kardo", "please", "go", "ahead",
  "sari", "seri", "aama", "aamam", "amam", "podu", "podunga", "pannu", "pannunga", "ஆம்", "ஆமா", "ஆமாம்", "சரி", "ஓகே", "ஓக்கே", "போடு", "பண்ணு", "சேர்", "சேர்த்துக்கோ",
  "हाँ", "हां", "हा", "जी", "ठीक", "है", "ओके", "सही", "कर", "दो", "करो"]);
const YES_ONLY = new Set(["ji", "hai", "do", "kar", "karo", "please", "go", "ahead", "जी", "है", "कर", "दो", "करो", "சேர்"]); // never a yes on their own
const YES = /^(haan|haa|ha|han|haanji|haan ji|ji haan|yes|ok|okay|theek hai|thik hai|confirm|sahi hai|yeah|yep|ஆம்|ஆமா|ஆமாம்|சரி|ஓகே|हाँ|हां|हा|जी हाँ|जी हां|हाँ जी|हां जी|ठीक है)$/;
const NO = /^(nahi|nahin|na|no|cancel|mat karo|rehne do|ji nahi|nope|இல்லை|இல்ல|வேண்டாம்|வேணாம்|ரத்து|नहीं|नही|ना|मत करो|रहने दो|कैंसल)$/;

export function yesNo(text: string): "confirm" | "cancel" | null {
  const words = text.toLowerCase().replace(/[.,!?।]/g, "").normalize("NFC").trim().split(/\s+/);
  const clean = words.filter((word, i) => word !== words[i - 1]).join(" "); // "haan haan"
  if (YES.test(clean)) return "confirm";
  if (NO.test(clean)) return "cancel";
  const parts = clean.split(" ");
  if (parts.length <= 4 && parts.every((w) => YES_WORDS.has(w)) && parts.some((w) => !YES_ONLY.has(w))) return "confirm";
  return null;
}
