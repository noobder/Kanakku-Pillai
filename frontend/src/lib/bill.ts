// The list a customer is buying from. It lives on the screen until it is paid or put on their account.
import { api, type Intent, type Item } from "./api";
import { sendBill, stockUnits, unitName, type Plan } from "./commands";
import { inr, num } from "./format";
import type { Strings } from "./i18n";

export interface BillLine { item_id: number; name: string; unit: string; qty: number; price: number }

export const billTotal = (bill: BillLine[]) => Math.round(bill.reduce((sum, l) => sum + l.qty * l.price, 0) * 100) / 100;

export const billText = (bill: BillLine[], t: Strings, money: (n: number) => string = inr) =>
  t.bill.list(bill.map((l) => `${num(l.qty)} ${unitName(t, l.unit)} ${l.name} ${money(l.qty * l.price)}`).join(", "), money(billTotal(bill)));

/** While a bill is open, words that sound like a sale or a payment are about the bill. */
export function aboutBill(intent: Intent, open: boolean, awaiting: boolean): Intent {
  const as = (bill_op: Intent["bill_op"]): Intent => ({ ...intent, type: "bill", bill_op });
  if (intent.type === "bill") return intent;
  if (intent.type === "record_sale" && intent.item_id && (open || intent.items.length > 1)) return as("add");
  if (!open) return intent;
  if (intent.type === "add_credit" && !intent.item_id && !intent.amount) return as("account");
  if (intent.type === "record_payment" && !intent.amount) return as("pay");
  // "Ramesh" in answer to "whose account?"
  if (awaiting && intent.customer && !intent.amount && ["check_balance", "add_customer", "unknown"].includes(intent.type)) return as("account");
  return intent;
}

function changed(bill: BillLine[], intent: Intent, items: Item[], t: Strings): { bill: BillLine[]; warnings: string[] } {
  const next = bill.map((l) => ({ ...l }));
  const warnings: string[] = [];
  const wanted = intent.items.length ? intent.items : intent.item_id ? [{ item_id: intent.item_id, item: intent.item ?? "", qty: intent.qty ?? 1, unit: intent.unit }] : [];
  for (const line of wanted) {
    const item = items.find((i) => i.id === line.item_id);
    if (!item) {
      warnings.push(t.notInList(line.item));
      continue;
    }
    const at = next.findIndex((l) => l.item_id === item.id);
    if (intent.bill_op === "remove") {
      if (at >= 0) next.splice(at, 1);
      continue;
    }
    const units = stockUnits(item, line.qty, line.unit ?? item.unit);
    if (units === null) {
      warnings.push(t.wrongUnit(item.name, unitName(t, item.unit), unitName(t, line.unit ?? "")));
      continue;
    }
    const qty = intent.bill_op === "set" || at < 0 ? units : next[at].qty + units;
    if (qty > item.qty) {
      warnings.push(t.bill.short(item.name, `${num(item.qty)} ${unitName(t, item.unit)}`));
      continue;
    }
    const entry = { item_id: item.id, name: item.name, unit: item.unit, qty, price: item.price };
    if (at >= 0) next[at] = entry;
    else next.push(entry);
  }
  return { bill: next, warnings };
}

export async function planBill(intent: Intent, bill: BillLine[], t: Strings): Promise<{ bill: BillLine[]; plan: Plan }> {
  const spoken = (n: number) => t.rupees(Math.round(n * 100) / 100);
  const say = (make: (money: (n: number) => string) => string, choices?: { label: string; intent: Intent }[]): Plan => ({ kind: "answer", text: make(inr), speech: make(spoken), choices });
  const again = (bill_op: Intent["bill_op"]): Intent => ({ ...intent, type: "bill", bill_op, items: [], item_id: null, item: null, customer: null, customer_id: null, candidates: [] });
  const op = intent.bill_op ?? "add";

  if (op === "clear") return { bill: [], plan: say(() => t.bill.cleared) };
  if (op === "add" || op === "set" || op === "remove") {
    const { bill: next, warnings } = changed(bill, intent, await api.items(), t);
    return { bill: next, plan: say((money) => [...warnings, next.length ? `${billText(next, t, money)} ${t.bill.more}` : t.bill.empty].join(" ")) };
  }
  if (!bill.length) return { bill, plan: say(() => t.bill.empty) };
  if (op === "read") return { bill, plan: say((money) => billText(bill, t, money)) };
  if (op === "done") {
    const choices = [{ label: t.bill.paying, intent: again("pay") }, { label: t.bill.account, intent: again("account") }];
    return { bill, plan: say((money) => `${billText(bill, t, money)} ${t.bill.ask}`, choices) };
  }

  const total = billTotal(bill);
  const lines = bill.map((l) => ({ item_id: l.item_id, qty: l.qty, unit: l.unit }));
  if (op === "pay") {
    const text = (money: (n: number) => string) => `${t.bill.pay(money(total))} ${t.bill.tap}`;
    return {
      bill,
      plan: {
        kind: "confirm", text: text(inr), speech: text(spoken), askMode: true, payMode: intent.mode === "upi" ? "upi" : "cash", clearsBill: true, // the owner says yes (or taps) once paid
        run: async (mode) => {
          await api.addBill({ lines, mode });
          // A known customer paying for their bill gets it by SMS too.
          const sent = intent.customer_id ? await sendBill(t, intent.customer_id, lines, mode) : { text: "" };
          return { text: `${t.bill.paid} ${sent.text}`.trim(), speech: t.bill.paid, link: sent.link };
        },
      },
    };
  }

  // account
  if (!intent.customer) return { bill, plan: say(() => t.bill.whose) };
  const known = intent.customer_id ? (await api.customers()).find((c) => c.id === intent.customer_id) : undefined;
  const name = known?.name ?? intent.customer;
  const text = (money: (n: number) => string) => `${known ? "" : t.newKhata}${t.bill.credit(money(total), name)}`;
  return {
    bill,
    plan: {
      kind: "confirm", clearsBill: true, text: text(inr), speech: text(spoken), askMode: false, needPhone: !known?.phone, checkPhone: !known?.phone, phone: intent.phone ?? "",
      editName: known ? undefined : name,
      run: async (_mode, phone, edited) => {
        const saved = await api.addBill({ lines, mode: "credit", customer_phone: phone, ...(known ? { customer_id: known.id } : { customer_name: edited || name }) });
        const now = (await api.customers()).find((c) => c.id === saved.customer_id)!;
        const sent = await sendBill(t, now.id, lines, "credit");
        return { text: `${t.bill.paid} ${t.doneBalance(now.name, inr(now.balance))} ${sent.text}`.trim(), speech: t.doneBalance(now.name, spoken(now.balance)), link: sent.link };
      },
    },
  };
}
