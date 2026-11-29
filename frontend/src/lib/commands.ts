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
      run: (mode: "cash" | "upi") => Promise<Outcome>;
    }
  | ({ kind: "answer" } & Outcome)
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
function stockUnits(item: Item, qty: number, unit: string): number | null {
  if (unit === item.unit || (COUNTED.includes(unit) && COUNTED.includes(item.unit))) return qty;
  if (unit === "case") return qty * item.case_size;
  if (unit === "dozen" && COUNTED.includes(item.unit)) return qty * 12;
  if (unit === "g" && item.unit === "kg") return qty / 1000;
  return null;
}

const unitName = (t: Strings, unit: string) => t.units[unit] ?? unit;
const quantity = (t: Strings, qty: number, unit: string) => `${num(qty)} ${unitName(t, unit)}`;
const wrongUnit = (t: Strings, item: Item, unit: string) =>
  t.wrongUnit(item.name, unitName(t, item.unit), unitName(t, unit));

export async function planFor(intent: Intent, t: Strings): Promise<Plan> {
  const spoken = spokenIn(t);
  const confirmPlan = (
    question: (money: (n: number) => string) => string,
    run: (mode: "cash" | "upi") => Promise<Outcome>,
    askMode = false,
  ): Plan => ({ kind: "confirm", text: question(inr), speech: question(spoken), askMode, run });

  switch (intent.type) {
    case "add_credit":
    case "record_payment": {
      const credit = intent.type === "add_credit";
      const { customer, customer_id, amount } = intent;
      if (!customer) return answer(t.whoseAccount);
      if (!amount || amount <= 0) return answer(t.howMuch);
      if (!credit && !customer_id) return answer(t.noKhata(customer));

      return confirmPlan(
        (money) =>
          credit
            ? `${customer_id ? "" : t.newKhata}${t.askUdhaar(customer, money(amount))}`
            : t.askPayment(customer, money(amount)),
        async () => {
          const result = await api.addTransaction({
            ...(customer_id ? { customer_id } : { customer_name: customer }),
            type: credit ? "udhaar" : "payment",
            amount,
          });
          const { name, balance } = result.customer;
          return { text: t.doneBalance(name, inr(balance)), speech: t.doneBalance(name, spoken(balance)) };
        },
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
          return { text: t.saleDone(mode === "upi" ? t.upi : t.cash, left), speech: t.saleDoneSpeech(left) };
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

    case "question":
      return intent.reply ? answer(intent.reply) : { kind: "unknown" };

    case "add_customer": {
      const name = intent.customer;
      if (!name) return answer(t.whoseAccount);
      if (intent.customer_id) return answer(t.customerExists(name));
      return confirmPlan(
        () => `${t.askAddCustomer(name)} ${t.addCheck}`,
        async () => {
          const customer = await api.addCustomer({ name, phone: "" });
          return { text: t.customerAdded(customer.name), speech: t.customerAdded(customer.name) };
        },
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
