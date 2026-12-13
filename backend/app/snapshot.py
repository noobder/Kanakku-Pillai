"""The shop's figures, given to the AI only to answer a question. No phone numbers.

The owner's side gets the whole history. An employee gets today's counter facts only.
"""

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from typing import Optional

from sqlmodel import Session, select

from .models import Customer, Distributor, Item, Note, Order, Purchase, Sale, Transaction
from .routers.customers import list_customers
from .routers.items import item_out
from .routers.summary import today_summary

# Newest first, so a very old shop drops its oldest lines and never grows without limit.
MAX_ENTRIES, MAX_SALES = 600, 300


def _money() -> dict:
    return {"sales": 0.0, "cash": 0.0, "upi": 0.0, "on_credit": 0.0, "credit_given": 0.0, "payments_received": 0.0,
            "discounts_given": 0.0}


def _history(session: Session, items: dict[int, str]) -> dict:
    names = {c.id: c.name for c in session.exec(select(Customer)).all()}
    sales = session.exec(select(Sale).order_by(Sale.created_at.desc())).all()
    entries = session.exec(select(Transaction).order_by(Transaction.created_at.desc())).all()
    days: dict[str, dict] = defaultdict(_money)
    products: dict[str, dict] = defaultdict(lambda: {"qty": 0.0, "rupees": 0.0})
    for s in sales:
        day = days[s.created_at.date().isoformat()]
        day["sales"] += s.amount
        day["on_credit" if s.mode == "credit" else s.mode] += s.amount
        if s.item_id in items:
            products[items[s.item_id]]["qty"] += s.qty
            products[items[s.item_id]]["rupees"] += s.amount
    for t in entries:
        kind = "credit_given" if t.type == "udhaar" else "discounts_given" if t.mode == "discount" else "payments_received"
        days[t.created_at.date().isoformat()][kind] += t.amount
    months: dict[str, dict] = defaultdict(_money)
    for day, figures in days.items():
        for key, value in figures.items():
            months[day[:7]][key] += value
    rounded = lambda table: {k: {n: round(v, 2) for n, v in row.items()} for k, row in sorted(table.items())}
    suppliers = {d.id: d.name for d in session.exec(select(Distributor)).all()}
    return {
        "totals_by_day": rounded(days),
        "totals_by_month": rounded(months),
        "product_sales_all_time": rounded(products),
        "credit_and_payment_entries": [
            {"date": t.created_at.isoformat(timespec="minutes"), "customer": names.get(t.customer_id), "type": t.type,
             "rupees": t.amount, "mode": t.mode,
             # what was bought in this entry, with the rate charged; older entries only have a note
             "products": [{k: p.get(k) for k in ("name", "qty", "unit", "rate", "amount")} for p in (t.lines or [])]
             or None, "note": t.note or None} for t in entries[:MAX_ENTRIES]],
        "sales_entries": [
            {"date": s.created_at.isoformat(timespec="minutes"), "item": items.get(s.item_id), "qty": s.qty,
             "rupees": s.amount, "mode": s.mode} for s in sales[:MAX_SALES]],
        "restock_orders": [
            {"date": p.created_at.date().isoformat(), "supplier": suppliers.get(p.distributor_id), "status": p.status,
             "paid": p.paid, "lines": p.lines} for p in session.exec(select(Purchase)).all()],
        "whatsapp_orders": [
            {"date": o.created_at.date().isoformat(), "supplier": suppliers.get(o.distributor_id), "status": o.status}
            for o in session.exec(select(Order)).all()],
        "notes_for_owner": [
            {"date": n.created_at.date().isoformat(), "from": n.user_name, "text": n.text, "seen": n.done}
            for n in session.exec(select(Note)).all()],
    }


def report(session: Session, start: date, end: date, customer: Optional[str] = None,
           item: Optional[str] = None) -> dict:
    """Exact totals for a date range (both days included), optionally for one customer or one item."""
    low, high = datetime.combine(start, time.min), datetime.combine(end, time.max)
    names = {c.id: c.name for c in session.exec(select(Customer)).all()}
    items = {i.id: i for i in session.exec(select(Item)).all()}
    result = {"from": start.isoformat(), "to": end.isoformat()}
    same = lambda a, b: a.strip().casefold() == b.strip().casefold()
    if not customer:
        sales = session.exec(select(Sale).where(Sale.created_at >= low, Sale.created_at <= high)).all()
        if item:
            wanted = {i for i, row in items.items() if same(row.name, item)}
            if not wanted:
                return {**result, "error": f"No item called {item}."}
            sales = [s for s in sales if s.item_id in wanted]
            result.update(item=item, quantity_sold=round(sum(s.qty for s in sales), 2))
        result.update(sales_rupees=round(sum(s.amount for s in sales), 2), number_of_sales=len(sales),
                      **{f"sales_{mode}_rupees": round(sum(s.amount for s in sales if s.mode == mode), 2)
                         for mode in ("cash", "upi", "credit")})
    if not item:
        entries = session.exec(select(Transaction).where(Transaction.created_at >= low, Transaction.created_at <= high)).all()
        if customer:
            wanted = {i for i, name in names.items() if same(name, customer)}
            if not wanted:
                return {**result, "error": f"No customer called {customer}."}
            entries = [t for t in entries if t.customer_id in wanted]
            result["customer"] = customer
        result.update(credit_given_rupees=round(sum(t.amount for t in entries if t.type == "udhaar"), 2),
                      payments_received_rupees=round(sum(t.amount for t in entries if t.type == "payment"), 2))
    return result


def periods(session: Session) -> dict:
    today = date.today()
    monday = today - timedelta(days=today.weekday())
    first = today.replace(day=1)
    last_month_end = first - timedelta(days=1)
    spans = {
        "today": (today, today), "yesterday": (today - timedelta(days=1),) * 2,
        "this_week": (monday, today), "last_week": (monday - timedelta(days=7), monday - timedelta(days=1)),
        "last_7_days": (today - timedelta(days=6), today), "last_30_days": (today - timedelta(days=29), today),
        "this_month": (first, today), "last_month": (last_month_end.replace(day=1), last_month_end),
    }
    return {name: report(session, *span) for name, span in spans.items()}


def shop_snapshot(session: Session, full: bool = True) -> dict:
    customers = [{"name": c["name"], "owes_rupees": c["balance"]} for c in list_customers(session)]
    distributors = {d.id: d.name for d in session.exec(select(Distributor)).all()}
    every = session.exec(select(Item)).all()
    items = [item_out(i) for i in every if i.active]
    from .routers.shop import assistant_name, shop_details

    shop = shop_details(session)
    data = {
        "assistant_name": assistant_name(session),
        "shop": {"name": shop["shop_name"] or "(not filled in yet: Settings, Shop and owner)",
                 "owner_name": shop["owner_name"] or "(not filled in yet)",
                 "owner_mobile_saved": bool(shop["owner_phone"]),  # the number itself is never given to the AI
                 "sms_sends_by_itself": shop["sms_auto"]},
        "date_today": f"{date.today():%A, %d %B %Y}",
        "number_of_customers": len(customers),
        "total_owed_to_shop_rupees": round(sum(max(c["owes_rupees"], 0) for c in customers), 2),
        "customers_owing_most": [c["name"] for c in sorted(customers, key=lambda c: -c["owes_rupees"])[:5] if c["owes_rupees"] > 0],
        "customers": customers,
        "items": [{"name": i["name"], "stock": i["qty"], "unit": i["unit"], "price_rupees": i["price"],
                   "sold_per_day": i["per_day"], "sold_last_30_days": i["sold_30"], "days_left": i["days_left"],
                   "runs_out_on": i["runs_out_on"], "low_stock": i["low_stock"],
                   "distributor": distributors.get(i["distributor_id"])} for i in items],
    }
    if not full:  # a worker may look up one account or product, not the shop's money
        del data["total_owed_to_shop_rupees"], data["customers_owing_most"]
    if full:
        from types import SimpleNamespace

        from .routers.dashboard import alerts_for  # imported here: the dashboard imports these routers too

        data["dashboard_alerts"] = alerts_for(session, SimpleNamespace(role="admin"))
        from .routers.board import analysis  # imported here, like the dashboard

        study = analysis(session)
        study.pop("sales_trend")  # the daily totals are in the history already
        data["analysis_last_30_days"] = study
        cost: dict[int, float] = {}
        for purchase in sorted(session.exec(select(Purchase)).all(), key=lambda p: p.created_at):
            for line in purchase.lines:
                if line.get("rate"):
                    cost[line["item_id"]] = line["rate"]
        names = {i.id: i.name for i in every}
        for row in data["items"]:
            item_id = next((i for i, n in names.items() if n == row["name"]), None)
            if item_id in cost:
                row["last_cost_rupees"] = cost[item_id]
        today = today_summary(session)
        today.pop("recent_activity")
        data["today_rupees"] = today
        data["ready_totals"] = periods(session)
        data["history"] = _history(session, {i.id: i.name for i in every})
        from .routers.purchases import supplier_account  # imported here, like the dashboard

        from .models import CustomerOrder

        data["online_orders"] = [
            {"number": o.id, "customer": o.name, "status": o.status, "rupees": o.total, "pickup": o.pickup,
             "products": [f"{l['name']} {l['qty']:g} {l['unit']}" for l in o.lines], "placed": o.created_at.isoformat(timespec="minutes"),
             "payment": ("paid by UPI" if o.pay_mode == "upi" else "on their account" if o.pay_mode == "credit"
                         else "cash when handed over" if o.pay_choice == "cash" else "not chosen yet")}
            for o in session.exec(select(CustomerOrder).where(CustomerOrder.status.in_(("new", "accepted", "ready")))).all()]
        data["vendors"] = []
        for d in session.exec(select(Distributor).order_by(Distributor.name)).all():
            account = supplier_account(d.id, session, "en")
            data["vendors"].append({
                "name": d.name, "shop_owes_them_rupees": account["owed"], "bought_rupees": account["bought"],
                "paid_rupees": account["paid"], "supplies": account["items"],
                "bought_from_them": [{k: p[k] for k in ("name", "qty", "unit", "rupees", "last_rate", "last_date")}
                                     for p in account["products"][:15]],
                "last_entries": [{"date": e["created_at"][:10], "type": e["type"], "rupees": e["amount"],
                                  "note": e["note"]} for e in account["entries"][:10]]})
    return data
