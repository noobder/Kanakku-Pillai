// Turns a parsed intent into what the app should say and do.

import { api, type Intent, type Item, type Order, type TodaySummary } from "./api";
import { inr, num } from "./format";
import type { Strings } from "./i18n";

export interface Outcome {
  text: string;
  speech: string;
  orders?: Order[];
}

export type Plan =
  | {
      kind: "confirm";
      text: string;
      speech: string;
      askMode: boolean; // sales: cash or UPI?
      needPhone?: boolean; // a mobile number must be given before saving
      phone?: string;
      payMode?: "cash" | "upi"; // preselected
      tapOnly?: boolean; // money in hand: only the button saves, never a spoken word
      clearsBill?: boolean; // saving this settles the open bill
      run: (mode: "cash" | "upi", phone?: string) => Promise<Outcome>;
    }
  | ({ kind: "answer"; page?: string; choices?: { label: string; intent: Intent }[] } & Outcome)
  | { kind: "unknown"; reply?: string };

const answer = (text: string, speech = text): Plan => ({ kind: "answer", text, speech });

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

export async function planFor(intent: Intent, t: Strings): Promise<Plan> {
  const spoken = spokenIn(t);
  const confirmPlan = (
    question: (money: (n: number) => string) => string,
    run: (mode: "cash" | "upi", phone?: string) => Promise<Outcome>,
    askMode = false,
    needPhone = false,
  ): Plan => ({ kind: "confirm", text: question(inr), speech: question(spoken), askMode, needPhone, phone: intent.phone ?? "", run });

  // Two people with the same name: never guess, show their numbers and ask.
  if (intent.candidates?.length) {
    const people = (await api.customers()).filter((c) => intent.candidates!.includes(c.id));
    const label = (c: (typeof people)[number]) => `${c.name} · ${c.phone ? `••${c.phone.slice(-4)}` : t.dup.noNumber} · ${inr(c.balance)}`;
    const text = t.dup.which(intent.customer ?? "");
    return {
      kind: "answer",
      text,
      speech: `${text} ${people.map(label).join("; ")}`,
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
          async (_mode, phone) => {
            const id = customer_id ?? (await api.addCustomer({ name: customer, phone: phone ?? "" })).id;
            const result = await api.addSale({ item_id: item.id, qty: units, unit: item.unit, mode: "credit", customer_id: id, customer_phone: phone, amount: total });
            const now = (await api.customers()).find((c) => c.id === id)!;
            const left = `${quantity(t, result.item.qty, item.unit)} ${item.name}`;
            return { text: `${t.doneBalance(now.name, inr(now.balance))} ${t.dup.left(left)}`, speech: t.doneBalance(now.name, spoken(now.balance)) };
          },
          false,
          needPhone,
        );
      }

      return confirmPlan(
        (money) =>
          credit
            ? `${customer_id ? "" : t.newKhata}${t.askUdhaar(customer, money(amount!))}`
            : t.askPayment(customer, money(amount!)),
        async (_mode, phone) => {
          const result = await api.addTransaction({
            ...(customer_id ? { customer_id } : { customer_name: customer }),
            customer_phone: phone,
            type: credit ? "udhaar" : "payment",
            amount: amount!,
          });
          const { name, balance } = result.customer;
          return { text: t.doneBalance(name, inr(balance)), speech: t.doneBalance(name, spoken(balance)) };
        },
        false,
        needPhone,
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
      const name = intent.item;
      if (!name) return answer(t.whatProduct);
      if (intent.item_id) return answer(t.productExists(name));
      const price = intent.price ?? intent.amount;
      if (!price) return answer(t.howMuch);
      const unit = intent.unit && intent.unit !== "case" && intent.unit !== "dozen" ? intent.unit : "piece";
      const qty = intent.qty ?? 0;
      return confirmPlan(
        (money) => t.askNewProduct(name, money(price), quantity(t, qty, unit)),
        async () => {
          const item = await api.createItem({ name, price, qty, unit });
          const text = t.productSaved(item.name, quantity(t, item.qty, item.unit), inr(item.price));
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

    case "open_page":
      return intent.page ? { kind: "answer", text: t.notes.opening, speech: t.notes.opening, page: intent.page } : { kind: "unknown" };

    case "question":
      return intent.reply ? answer(intent.reply) : { kind: "unknown" };

    case "add_customer": {
      const name = intent.customer;
      if (!name) return answer(t.whoseAccount);
      return confirmPlan(
        () => `${t.askAddCustomer(name)} ${t.addCheck}`,
        async (_mode, phone) => {
          const customer = await api.addCustomer({ name, phone: phone ?? "" });
          return { text: t.customerAdded(customer.name), speech: t.customerAdded(customer.name) };
        },
        false,
        true,
      );
    }

    default:
      return intent.reply ? { kind: "unknown", reply: intent.reply } : { kind: "unknown" };
  }
}

// Handled on the device so "haan" / "nahi" is instant and needs no server round trip.
const YES = /^(haan|haa|ha|han|haanji|haan ji|ji haan|yes|ok|okay|theek hai|thik hai|confirm|sahi hai|yeah|yep|ஆம்|ஆமா|ஆமாம்|சரி|ஓகே|हाँ|हां|हा|जी हाँ|जी हां|हाँ जी|हां जी|ठीक है)$/;
const NO = /^(nahi|nahin|na|no|cancel|mat karo|rehne do|ji nahi|nope|இல்லை|இல்ல|வேண்டாம்|வேணாம்|ரத்து|नहीं|नही|ना|मत करो|रहने दो|कैंसल)$/;

export function yesNo(text: string): "confirm" | "cancel" | null {
  const words = text.toLowerCase().replace(/[.,!?।]/g, "").normalize("NFC").trim().split(/\s+/);
  const clean = words.filter((word, i) => word !== words[i - 1]).join(" "); // "haan haan"
  return YES.test(clean) ? "confirm" : NO.test(clean) ? "cancel" : null;
}
