import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, type Intent, type Item } from "./api";
import { planFor, summarySpeech, yesNo } from "./commands";
import { STRINGS } from "./i18n";

vi.mock("./api", () => ({
  api: {
    customers: vi.fn(),
    items: vi.fn(),
    distributors: vi.fn(),
    addTransaction: vi.fn(),
    addSale: vi.fn(),
    createOrders: vi.fn(),
    today: vi.fn(),
    createItem: vi.fn(),
    suppliers: vi.fn(),
    addVendorBill: vi.fn(),
    onlineOrders: vi.fn(),
    onlineStep: vi.fn(),
    users: vi.fn(),
    decide: vi.fn(),
    purchases: vi.fn(),
    changePurchase: vi.fn(),
  },
}));

const intent = (over: Partial<Intent>): Intent => ({
  type: "unknown", customer: null, item: null, qty: null, unit: null, amount: null, price: null, items: [],
  confidence: 1, parser: "rules", llm_error: null, reply: null, customer_id: null, item_id: null, ...over,
});

const maggi: Item = {
  id: 1, name: "Maggi", qty: 96, unit: "packet", price: 14, avg_daily_sales: 15, case_size: 48,
  distributor_id: 1, days_left: 6.4, low_stock: false, suggested_qty: 0, aliases: [], distributor_name: "", reorder_level: 0, per_day: 1, rate_from: "typed", sold_30: 0, runs_out_on: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.items).mockResolvedValue([maggi]);
  vi.mocked(api.customers).mockResolvedValue([{ id: 1, name: "Ramesh Kumar", phone: "919876500001", balance: 1250 }]);
  vi.mocked(api.distributors).mockResolvedValue([{ id: 1, name: "Agarwal Traders", phone: "91", items: [] }]);
});

const { en, hi, ta } = STRINGS;

describe("yesNo", () => {
  it.each(["haan", "Haan.", "ha", "yes", "haan haan", "हाँ", "हाँ हाँ।", "haan ji", "ஆமா", "சரி", "ஆம்"])("%s confirms", (t) => {
    expect(yesNo(t)).toBe("confirm");
  });
  it.each(["nahi", "no", "nahi nahi", "नहीं", "cancel", "இல்லை", "வேண்டாம்"])("%s cancels", (t) => {
    expect(yesNo(t)).toBe("cancel");
  });
  it.each(["haan nahi", "Ramesh ka 500 udhaar", ""])("%s is neither", (t) => {
    expect(yesNo(t)).toBeNull();
  });
});

describe("planFor", () => {
  it("asks before saving udhaar, and saves only when run", async () => {
    vi.mocked(api.addTransaction).mockResolvedValue({ customer: { id: 1, name: "Ramesh Kumar", phone: "", balance: 1770 } });
    const plan = await planFor(intent({ type: "add_credit", customer: "Ramesh Kumar", customer_id: 1, amount: 520 }), en);
    expect(plan.kind).toBe("confirm");
    expect(api.addTransaction).not.toHaveBeenCalled();
    if (plan.kind !== "confirm") return;
    expect(plan.text).toBe("Add ₹520 credit to Ramesh Kumar's account?");
    await plan.run("cash");
    expect(api.addTransaction).toHaveBeenCalledWith({ customer_id: 1, type: "udhaar", amount: 520 });
  });

  it("says when a new khata will be opened", async () => {
    const plan = await planFor(intent({ type: "add_credit", customer: "Rakesh", amount: 10 }), en);
    expect(plan.kind === "confirm" && plan.text).toContain("New account: ");
  });

  it.each([
    [{ type: "add_credit", customer: "X", customer_id: 1 }, "How many rupees"],
    [{ type: "add_credit", amount: 5 }, "Whose account"],
    [{ type: "record_payment", customer: "Rakesh", amount: 200 }, "No account found"],
  ] as const)("does not offer to save incomplete command %o", async (over, message) => {
    const plan = await planFor(intent(over), en);
    expect(plan.kind === "answer" && plan.text).toContain(message);
  });

  it("prices a case sale by the case size", async () => {
    const plan = await planFor(intent({ type: "record_sale", item: "Maggi", item_id: 1, qty: 1, unit: "case" }), en);
    expect(plan.kind === "confirm" && plan.text).toContain("₹672");
  });

  it("refuses a unit the item is not sold in, before asking to confirm", async () => {
    const sale = await planFor(intent({ type: "record_sale", item: "Maggi", item_id: 1, qty: 2, unit: "kg" }), en);
    expect(sale.kind === "answer" && sale.text).toContain("is sold in packet");
    const order = await planFor(intent({ type: "place_order", items: [{ item: "Maggi", item_id: 1, qty: 2, unit: "kg" }] }), en);
    expect(order.kind).toBe("answer");
  });

  it("asks which one when two people share a name, and saves nothing", async () => {
    vi.mocked(api.customers).mockResolvedValue([
      { id: 1, name: "Akash", phone: "919876501111", balance: 10 },
      { id: 2, name: "Akash", phone: "919876502222", balance: 0 },
    ]);
    const plan = await planFor(intent({ type: "add_credit", customer: "Akash", amount: 50, candidates: [1, 2] }), en);
    expect(plan.kind === "answer" && plan.choices?.map((c) => c.intent.customer_id)).toEqual([1, 2]);
    expect(plan.kind === "answer" && plan.choices?.[1].label).toContain("2222"); // shown on screen
    expect(plan.kind === "answer" && plan.speech).not.toContain("2222"); // never read aloud
  });

  it("goods on credit lower the stock and ask a new customer's number", async () => {
    const plan = await planFor(intent({ type: "add_credit", customer: "Meena", item: "Maggi", item_id: 1, qty: 2, unit: "packet" }), en);
    expect(plan.kind === "confirm" && plan.needPhone).toBe(true);
    expect(plan.kind === "confirm" && plan.text).toContain("Give 2 packet Maggi to Meena on credit for ₹28?");
  });

  it("returns unknown for unknown", async () => {
    expect(await planFor(intent({}), en)).toEqual({ kind: "unknown" });
  });
});

describe("languages", () => {
  const udhaar = intent({ type: "add_credit", customer: "Ramesh Kumar", customer_id: 1, amount: 520 });

  it.each([
    [hi, "Ramesh Kumar के खाते में ₹520 उधार जोड़ना है?", "520 रुपये"],
    [ta, "Ramesh Kumar கணக்கில் ₹520 கடன் சேர்க்கவா?", "520 ரூபாய்"],
  ])("asks and speaks in the chosen language", async (t, shown, spoken) => {
    const plan = await planFor(udhaar, t);
    expect(plan.kind === "confirm" && plan.text).toBe(shown);
    expect(plan.kind === "confirm" && plan.speech).toContain(spoken);
  });

  it("speaks the summary with whole rupees", () => {
    const summary = { total_sales: 100.4, cash: 60, upi: 40, credit: 0, udhaar_given: 0, payments_collected: 0, total_outstanding: 5, recent_activity: [] };
    expect(summarySpeech(summary, en)).toContain("100 rupees");
    expect(summarySpeech(summary, ta)).toContain("100 ரூபாய்");
  });
});

import { screenFor } from "./screens";

describe("asking to see something opens its screen", () => {
  it.each([
    ["show me the notes", "notes"],
    ["I want to see the sales data", "hisaab"],
    ["show the analysis", "board"],
    ["can you open the products", "stock"],
    ["मुझे उधार दिखाओ", "udhaar"],
    ["விற்பனையைக் காட்டு", "hisaab"],
  ])("%s -> %s", (said, page) => expect(screenFor(said)).toBe(page));

  it("needs a word for seeing, so recording a sale does not jump away", () => {
    expect(screenFor("sold 2 maggi")).toBeNull();
    expect(screenFor("Ramesh took sugar on credit")).toBeNull();
  });
});

describe("shop owners' feedback", () => {
  it.each(["ok yes", "sari", "seri sari", "ok podu", "ஓகே சரி", "theek hai", "yes please", "okay save", "हाँ ठीक है"])("%s confirms", (t) => {
    expect(yesNo(t)).toBe("confirm");
  });
  it.each(["ji", "do", "please", "yes but 300", "ok wait"])("%s is not a yes", (t) => {
    expect(yesNo(t)).not.toBe("confirm");
  });

  it("puts several new products on one card and saves them all with the stock warning", async () => {
    vi.mocked(api.createItem).mockImplementation(async (body) => ({ ...maggi, id: 9, name: body.name!, qty: body.qty!, unit: body.unit!, price: body.price! }));
    const items = [
      { item: "Turmeric Powder", qty: 20, unit: "packet", item_id: null, price: 10, warn_below: 5 },
      { item: "Chili Powder", qty: 20, unit: "packet", item_id: null, price: 10, warn_below: 5 },
    ];
    const plan = await planFor(intent({ type: "add_product", items, parser: "llm" }), en);
    expect(plan.kind).toBe("confirm");
    if (plan.kind !== "confirm") return;
    expect(plan.text).toBe("Add these 2 new products: Turmeric Powder, ₹10, 20 packet, warn me below 5 packet; Chili Powder, ₹10, 20 packet, warn me below 5 packet?");
    await plan.run("cash");
    expect(api.createItem).toHaveBeenCalledTimes(2);
    expect(api.createItem).toHaveBeenCalledWith({ name: "Chili Powder", price: 10, qty: 20, unit: "packet", reorder_level: 5 });
  });

  it("asks when to warn about low stock before adding a product by voice", async () => {
    const plan = await planFor(intent({ type: "add_product", item: "Jeera", price: 30, qty: 5, parser: "llm" }), en);
    expect(plan.kind).toBe("answer");
    if (plan.kind === "answer") expect(plan.text).toContain("At what stock should I warn you for Jeera?");
  });

  it("asks whether goods from a vendor were paid for, and saves a paid bill as paid", async () => {
    vi.mocked(api.suppliers).mockResolvedValue([{ id: 3, name: "Akash", phone: "", upi_id: "", items: [], item_ids: [], owed: 0 }]);
    const goods = { type: "supplier_bill" as const, customer: "Akash", amount: 20, parser: "llm" as const, items: [{ item: "Maggi", qty: 10, unit: "packet", item_id: 1 }] };
    const asked = await planFor(intent(goods), en);
    expect(asked.kind === "answer" && asked.text).toBe("Did you pay Akash for these goods now (cash or UPI), or is it on credit, to pay later?");
    vi.mocked(api.addVendorBill).mockResolvedValue({ name: "Akash", owed: 0 } as never);
    const paid = await planFor(intent({ ...goods, mode: "cash" }), en);
    if (paid.kind !== "confirm") throw new Error("expected a card");
    expect(paid.text).toContain("paid now by cash?");
    await paid.run("cash");
    expect(api.addVendorBill).toHaveBeenCalledWith(3, expect.objectContaining({ paid: "cash", amount: 20 }));
  });
});


describe("decisions by voice", () => {
  const order = (id: number, name: string, status: string, extra = {}) => ({
    id, name, phone: "91", lines: [{ item_id: 1, name: "Maggi", qty: 2, unit: "packet", rate: 14, amount: 28 }], total: 28, pickup: true,
    address: "", note: "", status, pay_mode: null, reason: "", pay_choice: null, paid: false, customer_id: 9, came_from: "", handled_by: "",
    created_at: "", updated_at: "", count: 1, ...extra,
  });

  it("accepts the one new online order of a customer, after a yes", async () => {
    vi.mocked(api.onlineOrders).mockResolvedValue([order(7, "Kavya", "new"), order(8, "Meena", "new")] as never);
    const plan = await planFor(intent({ type: "online_order", step: "accept", customer: "kavya" }), en);
    expect(plan.kind).toBe("confirm");
    if (plan.kind !== "confirm") return;
    expect(plan.text).toContain("#7 from Kavya");
    expect(api.onlineStep).not.toHaveBeenCalled(); // nothing before the yes
    await plan.run("cash");
    expect(api.onlineStep).toHaveBeenCalledWith(7, "accept");
  });

  it("asks which when several fit, and accepts all on 'all'", async () => {
    vi.mocked(api.onlineOrders).mockResolvedValue([order(7, "Kavya", "new"), order(8, "Meena", "new")] as never);
    const ask = await planFor(intent({ type: "online_order", step: "accept" }), en);
    expect(ask.kind === "answer" && ask.text).toContain("Which online order?");
    const all = await planFor(intent({ type: "online_order", step: "accept", customer: "all" }), en);
    if (all.kind !== "confirm") throw new Error("expected a card");
    await all.run("cash");
    expect(api.onlineStep).toHaveBeenCalledTimes(2);
  });

  it("hands over with the way the owner said, or asks cash or UPI on the card", async () => {
    vi.mocked(api.onlineOrders).mockResolvedValue([order(7, "Kavya", "ready")] as never);
    const credit = await planFor(intent({ type: "online_order", step: "hand_over", order_no: 7, mode: "credit" }), en);
    if (credit.kind !== "confirm") throw new Error("expected a card");
    expect(credit.askMode).toBe(false);
    await credit.run("cash");
    expect(api.onlineStep).toHaveBeenCalledWith(7, "complete", { mode: "credit" });
    const unknown = await planFor(intent({ type: "online_order", step: "hand_over", order_no: 7 }), en);
    if (unknown.kind !== "confirm") throw new Error("expected a card");
    expect(unknown.askMode).toBe(true);
    await unknown.run("upi");
    expect(api.onlineStep).toHaveBeenLastCalledWith(7, "complete", { mode: "upi" });
  });

  it("lets a waiting worker join, and moves a restock order on", async () => {
    vi.mocked(api.users).mockResolvedValue([{ id: 4, name: "Ravi", username: "ravi", role: "employee", status: "pending" }]);
    const join = await planFor(intent({ type: "team_request", step: "approve_worker", customer: "ravi" }), en);
    if (join.kind !== "confirm") throw new Error("expected a card");
    await join.run("cash");
    expect(api.decide).toHaveBeenCalledWith(4, "employee");
    vi.mocked(api.purchases).mockResolvedValue([{ id: 3, status: "confirmed", total: 500, paid: false, supplier: { id: 1, name: "Agarwal Traders", phone: "" } }] as never);
    const got = await planFor(intent({ type: "restock", step: "received", customer: "agarwal" }), en);
    if (got.kind !== "confirm") throw new Error("expected a card");
    await got.run("cash");
    expect(api.changePurchase).toHaveBeenCalledWith(3, { status: "received" });
  });
});
