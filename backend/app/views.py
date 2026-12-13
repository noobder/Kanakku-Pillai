"""Views the AI can put on the board when someone asks to see something.

Every figure here comes from the books; the AI only chooses which view and for whom.
Each view has the same shape, so the screen draws them all the same way:
  {view, subject, period, stats: [{key, value, money}], chart: {type, x, series, stacked} | None,
   columns: [{key, money}], rows: [...]}
Labels are keys; the screen translates them.
"""

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from difflib import get_close_matches
from typing import Optional

from sqlmodel import Session, select

from .parser.base import VIEWS
from .models import Activity, Customer, Distributor, Item, Note, Order, Purchase, Sale, Transaction, User
from .routers.customers import balance_of
from .routers.items import item_out

MAX_ROWS = 60


class ViewError(ValueError):
    """Nothing to show: the reason is a key the screen and the AI both understand."""

    def __init__(self, reason: str, **detail):
        super().__init__(reason)
        self.reason, self.detail = reason, detail


def _money(value: float) -> float:
    return round(value, 2)


def _stat(key: str, value, money: bool = True) -> dict:
    return {"key": key, "value": _money(value) if money and isinstance(value, (int, float)) else value, "money": money}


def _find(name: str, choices: dict[int, str]) -> Optional[int]:
    """The best match for a spoken name: exact, then starts with, then contains, then close spelling."""
    wanted = " ".join(str(name).split()).casefold()
    if not wanted:
        return None
    folded = {i: n.casefold() for i, n in choices.items()}
    for test in (lambda n: n == wanted, lambda n: n.startswith(wanted), lambda n: wanted in n,
                 lambda n: n.split()[0] == wanted.split()[0] if n.split() else False):
        found = [i for i, n in folded.items() if test(n)]
        if len(found) == 1:
            return found[0]
    close = get_close_matches(wanted, list(folded.values()), n=1, cutoff=0.75)
    return next((i for i, n in folded.items() if close and n == close[0]), None)


def _month(text: Optional[str]) -> date:
    """First day of the month asked for: 'YYYY-MM', or this month."""
    if text:
        try:
            year, month = str(text)[:7].split("-")
            return date(int(year), int(month), 1)
        except ValueError:
            raise ViewError("bad_month")
    return date.today().replace(day=1)


def _next_month(first: date) -> date:
    return (first.replace(day=28) + timedelta(days=4)).replace(day=1)


def _span(params: dict, days: int = 30) -> tuple[date, date]:
    today = date.today()
    try:
        end = date.fromisoformat(str(params["to_date"])) if params.get("to_date") else today
        start = date.fromisoformat(str(params["from_date"])) if params.get("from_date") else end - timedelta(days=days - 1)
    except ValueError:
        raise ViewError("bad_dates")
    if start > end:
        start, end = end, start
    if (end - start).days > 366:
        start = end - timedelta(days=366)
    return start, end


def _between(model, start: date, end: date):
    return (model.created_at >= datetime.combine(start, time.min), model.created_at <= datetime.combine(end, time.max))


def _last_months(count: int = 12) -> list[date]:
    first = date.today().replace(day=1)
    months = [first]
    for _ in range(count - 1):
        months.append((months[-1] - timedelta(days=1)).replace(day=1))
    return list(reversed(months))


def sales_by_month(session: Session, params: dict) -> dict:
    months = _last_months(12)
    rows = {m.isoformat()[:7]: {"month": m.isoformat()[:7], "cash": 0.0, "upi": 0.0, "credit": 0.0} for m in months}
    for sale in session.exec(select(Sale).where(Sale.created_at >= datetime.combine(months[0], time.min))).all():
        row = rows.get(sale.created_at.date().isoformat()[:7])
        if row is not None and sale.mode in row:
            row[sale.mode] += sale.amount
    table = [{**r, **{k: _money(r[k]) for k in ("cash", "upi", "credit")},
              "total": _money(r["cash"] + r["upi"] + r["credit"])} for r in rows.values()]
    busy = [r for r in table if r["total"]]
    best = max(busy, key=lambda r: r["total"]) if busy else None
    this, last = table[-1]["total"], table[-2]["total"]
    return {
        "period": {"from": months[0].isoformat(), "to": date.today().isoformat()},
        "stats": [_stat("this_month", this), _stat("last_month", last),
                  _stat("twelve_months", sum(r["total"] for r in table)),
                  _stat("best_month", best["month"] if best else "-", money=False)],
        "chart": {"type": "bar", "x": "month", "series": ["cash", "upi", "credit"], "stacked": True, "data": table},
        "columns": [{"key": "month"}, {"key": "cash", "money": True}, {"key": "upi", "money": True},
                    {"key": "credit", "money": True}, {"key": "total", "money": True}],
        "rows": table[::-1],  # newest first in the table; the chart runs left to right
    }


def sales_by_day(session: Session, params: dict) -> dict:
    start, end = _span(params)
    days = (end - start).days + 1
    rows = {(start + timedelta(days=d)).isoformat(): {"date": (start + timedelta(days=d)).isoformat(),
                                                       "cash": 0.0, "upi": 0.0, "credit": 0.0} for d in range(days)}
    for sale in session.exec(select(Sale).where(*_between(Sale, start, end))).all():
        row = rows.get(sale.created_at.date().isoformat())
        if row is not None and sale.mode in row:
            row[sale.mode] += sale.amount
    table = [{**r, **{k: _money(r[k]) for k in ("cash", "upi", "credit")},
              "total": _money(r["cash"] + r["upi"] + r["credit"])} for r in rows.values()]
    total = sum(r["total"] for r in table)
    best = max(table, key=lambda r: r["total"]) if table else None
    return {
        "period": {"from": start.isoformat(), "to": end.isoformat()},
        "stats": [_stat("total_sales", total), _stat("per_day", total / days if days else 0),
                  _stat("best_day", best["date"] if best and best["total"] else "-", money=False),
                  _stat("credit_sales", sum(r["credit"] for r in table))],
        "chart": {"type": "bar" if days <= 45 else "line", "x": "date", "series": ["cash", "upi", "credit"],
                  "stacked": True, "data": table},
        "columns": [{"key": "date"}, {"key": "cash", "money": True}, {"key": "upi", "money": True},
                    {"key": "credit", "money": True}, {"key": "total", "money": True}],
        "rows": table[::-1],
    }


def customers(session: Session, params: dict) -> dict:
    entries = session.exec(select(Transaction)).all()
    last: dict[int, datetime] = {}
    owed: dict[int, float] = defaultdict(float)
    for t in entries:
        owed[t.customer_id] += t.amount if t.type == "udhaar" else -t.amount
        if t.customer_id not in last or t.created_at > last[t.customer_id]:
            last[t.customer_id] = t.created_at
    rows = [{"name": c.name, "phone": c.phone, "balance": _money(owed.get(c.id, 0.0)),
             "last_entry": last[c.id].date().isoformat() if c.id in last else ""}
            for c in session.exec(select(Customer)).all()]
    rows.sort(key=lambda r: -r["balance"])
    owing = [r for r in rows if r["balance"] > 0]
    return {
        "period": None,
        "stats": [_stat("customers", len(rows), money=False), _stat("customers_owing", len(owing), money=False),
                  _stat("total_owed", sum(r["balance"] for r in owing)),
                  _stat("biggest_owed", owing[0]["name"] if owing else "-", money=False)],
        "chart": {"type": "bar", "x": "name", "series": ["balance"], "stacked": False, "rows": 10} if owing else None,
        "columns": [{"key": "name"}, {"key": "phone", "private": True}, {"key": "balance", "money": True},
                    {"key": "last_entry"}],
        "rows": rows[:MAX_ROWS],
    }


def customer(session: Session, params: dict) -> dict:
    people = {c.id: c for c in session.exec(select(Customer)).all()}
    found = _find(params.get("customer") or "", {i: c.name for i, c in people.items()})
    if found is None:
        raise ViewError("no_customer", name=params.get("customer") or "")
    person = people[found]
    entries = sorted(session.exec(select(Transaction).where(Transaction.customer_id == found)).all(),
                     key=lambda t: t.created_at)
    months = {m.isoformat()[:7]: {"month": m.isoformat()[:7], "credit": 0.0, "paid": 0.0} for m in _last_months(6)}
    for t in entries:
        row = months.get(t.created_at.date().isoformat()[:7])
        if row is not None:
            row["credit" if t.type == "udhaar" else "paid"] += t.amount
    kind = lambda t: "credit" if t.type == "udhaar" else "discount" if t.mode == "discount" else "paid"
    rows = [{"date": t.created_at.isoformat(timespec="minutes").replace("T", " "), "entry": kind(t),
             "amount": _money(t.amount), "mode": t.mode or "", "note": t.note} for t in reversed(entries)]
    return {
        "subject": person.name,
        "phone": person.phone,
        "period": None,
        "stats": [_stat("balance", balance_of(session, found)),
                  _stat("credit_given", sum(t.amount for t in entries if t.type == "udhaar")),
                  _stat("paid", sum(t.amount for t in entries if t.type == "payment" and t.mode != "discount")),
                  _stat("entries", len(entries), money=False)],
        "chart": {"type": "bar", "x": "month", "series": ["credit", "paid"], "stacked": False,
                  "data": [{**r, "credit": _money(r["credit"]), "paid": _money(r["paid"])} for r in months.values()]},
        "columns": [{"key": "date"}, {"key": "entry"}, {"key": "amount", "money": True}, {"key": "mode"},
                    {"key": "note"}],
        "rows": rows[:MAX_ROWS],
    }


def credit_by_month(session: Session, params: dict) -> dict:
    first = _month(params.get("month"))
    after = _next_month(first)
    entries = session.exec(select(Transaction).where(
        Transaction.created_at >= datetime.combine(first, time.min),
        Transaction.created_at < datetime.combine(after, time.min))).all()
    names = {c.id: c.name for c in session.exec(select(Customer)).all()}
    people: dict[int, dict] = {}
    for t in entries:
        row = people.setdefault(t.customer_id, {"name": names.get(t.customer_id, "?"), "credit": 0.0, "paid": 0.0,
                                                "discount": 0.0})
        row["credit" if t.type == "udhaar" else "discount" if t.mode == "discount" else "paid"] += t.amount
    rows = sorted(({**r, **{k: _money(r[k]) for k in ("credit", "paid", "discount")},
                    "balance_now": balance_of(session, i)} for i, r in people.items()),
                  key=lambda r: -r["credit"])
    return {
        "period": {"from": first.isoformat(), "to": (after - timedelta(days=1)).isoformat()},
        "subject": first.isoformat()[:7],
        "stats": [_stat("credit_given", sum(r["credit"] for r in rows)), _stat("paid", sum(r["paid"] for r in rows)),
                  _stat("discount", sum(r["discount"] for r in rows)),
                  _stat("customers", len(rows), money=False)],
        "chart": {"type": "bar", "x": "name", "series": ["credit", "paid"], "stacked": False, "rows": 10} if rows else None,
        "columns": [{"key": "name"}, {"key": "credit", "money": True}, {"key": "paid", "money": True},
                    {"key": "discount", "money": True}, {"key": "balance_now", "money": True}],
        "rows": rows[:MAX_ROWS],
    }


def products(session: Session, params: dict) -> dict:
    rows = []
    for item in session.exec(select(Item).where(Item.active == True)).all():  # noqa: E712
        out = item_out(item)
        rows.append({"name": item.name, "stock": out["qty"], "unit": item.unit, "price": item.price,
                     "sold_30": out["sold_30"], "days_left": out["days_left"] if out["days_left"] is not None else "",
                     "low_stock": out["low_stock"]})
    rows.sort(key=lambda r: -r["sold_30"])
    return {
        "period": None,
        "stats": [_stat("products", len(rows), money=False),
                  _stat("low_stock", sum(1 for r in rows if r["low_stock"]), money=False),
                  _stat("stock_value", sum(max(r["stock"], 0) * r["price"] for r in rows)),
                  _stat("best_seller", rows[0]["name"] if rows and rows[0]["sold_30"] else "-", money=False)],
        "chart": {"type": "bar", "x": "name", "series": ["sold_30"], "stacked": False, "rows": 10} if rows else None,
        "columns": [{"key": "name"}, {"key": "stock"}, {"key": "unit"}, {"key": "price", "money": True},
                    {"key": "sold_30"}, {"key": "days_left"}],
        "rows": rows[:MAX_ROWS],
    }


def product(session: Session, params: dict) -> dict:
    items = {i.id: i for i in session.exec(select(Item)).all() if i.active}
    found = _find(params.get("item") or "", {i: it.name for i, it in items.items()})
    if found is None:
        raise ViewError("no_item", name=params.get("item") or "")
    item = items[found]
    out = item_out(item)
    start, end = _span(params)
    rows = {(start + timedelta(days=d)).isoformat(): {"date": (start + timedelta(days=d)).isoformat(), "qty": 0.0,
                                                       "amount": 0.0} for d in range((end - start).days + 1)}
    for sale in session.exec(select(Sale).where(Sale.item_id == found, *_between(Sale, start, end))).all():
        row = rows[sale.created_at.date().isoformat()]
        row["qty"] += sale.qty
        row["amount"] += sale.amount
    table = [{**r, "qty": round(r["qty"], 2), "amount": _money(r["amount"])} for r in rows.values()]
    return {
        "subject": item.name,
        "period": {"from": start.isoformat(), "to": end.isoformat()},
        "stats": [_stat("stock", f"{out['qty']:g} {item.unit}", money=False), _stat("price", item.price),
                  _stat("sold_in_period", f"{sum(r['qty'] for r in table):g} {item.unit}", money=False),
                  _stat("days_left", "-" if out["days_left"] is None else f"{out['days_left']:g}", money=False)],
        "chart": {"type": "bar", "x": "date", "series": ["qty"], "stacked": False, "data": table},
        "columns": [{"key": "date"}, {"key": "qty"}, {"key": "amount", "money": True}],
        "rows": table[::-1],
    }


def notes(session: Session, params: dict) -> dict:
    found = sorted(session.exec(select(Note)).all(), key=lambda n: n.created_at, reverse=True)
    return {
        "period": None,
        "stats": [_stat("notes", len(found), money=False),
                  _stat("unread", sum(1 for n in found if not n.done), money=False)],
        "chart": None,
        "columns": [{"key": "date"}, {"key": "from"}, {"key": "text"}, {"key": "seen"}],
        "rows": [{"date": n.created_at.isoformat(timespec="minutes").replace("T", " "), "from": n.user_name,
                  "text": n.text, "seen": n.done} for n in found[:MAX_ROWS]],
    }


def orders(session: Session, params: dict) -> dict:
    """Every order to a vendor: restock orders, and orders sent on WhatsApp ("place an order")."""
    suppliers = {d.id: d.name for d in session.exec(select(Distributor)).all()}
    found = sorted(session.exec(select(Purchase)).all(), key=lambda p: p.created_at, reverse=True)
    sent = session.exec(select(Order)).all()
    value = lambda p: sum((line.get("rate") or 0) * (line.get("qty") or 0) for line in p.lines)
    open_ = [p for p in found if p.status not in ("received", "cancelled")] + [o for o in sent if o.status != "Delivered"]
    what = lambda lines: ", ".join(f"{line.get('name', '?')} {line.get('qty', 0):g} {line.get('unit') or ''}".strip()
                                   for line in lines)[:120]
    rows = [{"when": p.created_at, "date": p.created_at.date().isoformat(), "supplier": suppliers.get(p.distributor_id, "?"),
             "status": p.status, "lines": what(p.lines), "value": _money(value(p)), "paid": p.paid} for p in found]
    rows += [{"when": o.created_at, "date": o.created_at.date().isoformat(), "supplier": suppliers.get(o.distributor_id, "?"),
              "status": o.status.lower(), "lines": what(o.lines), "value": 0, "paid": False} for o in sent]
    rows.sort(key=lambda r: r["when"], reverse=True)
    for row in rows:
        row.pop("when")
    return {
        "period": None,
        "stats": [_stat("orders", len(rows), money=False), _stat("open_orders", len(open_), money=False),
                  _stat("unpaid", sum(value(p) for p in found if not p.paid and p.status == "received"))],
        "chart": None,
        "columns": [{"key": "date"}, {"key": "supplier"}, {"key": "status"}, {"key": "lines"},
                    {"key": "value", "money": True}, {"key": "paid"}],
        "rows": rows[:MAX_ROWS],
    }


def _cost(purchase: Purchase) -> float:
    return sum((line.get("rate") or 0) * (line.get("qty") or 0) for line in purchase.lines)


def income_expense(session: Session, params: dict) -> dict:
    """Money in and out for one month: sales against stock bought from suppliers and discounts given.
    Stock counts as spent on the day it was received, at the rate agreed with the supplier."""
    first = _month(params.get("month"))
    after = _next_month(first)
    last = min(after - timedelta(days=1), max(date.today(), first))
    days = {(first + timedelta(days=d)).isoformat(): {"date": (first + timedelta(days=d)).isoformat(), "income": 0.0,
                                                      "stock_bought": 0.0, "discounts": 0.0}
            for d in range((last - first).days + 1)}
    start, stop = datetime.combine(first, time.min), datetime.combine(after, time.min)
    split = {"cash": 0.0, "upi": 0.0, "credit": 0.0}
    for sale in session.exec(select(Sale).where(Sale.created_at >= start, Sale.created_at < stop)).all():
        if (row := days.get(sale.created_at.date().isoformat())) is not None:
            row["income"] += sale.amount
        split[sale.mode] = split.get(sale.mode, 0.0) + sale.amount
    collected = 0.0
    for t in session.exec(select(Transaction).where(Transaction.type == "payment", Transaction.created_at >= start,
                                                    Transaction.created_at < stop)).all():
        if t.mode == "discount":
            if (row := days.get(t.created_at.date().isoformat())) is not None:
                row["discounts"] += t.amount
        else:
            collected += t.amount
    unpaid = 0.0
    for p in session.exec(select(Purchase).where(Purchase.status == "received", Purchase.updated_at >= start,
                                                 Purchase.updated_at < stop)).all():
        if (row := days.get(p.updated_at.date().isoformat())) is not None:
            row["stock_bought"] += _cost(p)
        if not p.paid:
            unpaid += _cost(p)
    table = []
    for r in days.values():
        spent = r["stock_bought"] + r["discounts"]
        table.append({"date": r["date"], "income": _money(r["income"]), "stock_bought": _money(r["stock_bought"]),
                      "discounts": _money(r["discounts"]), "expenses": _money(spent), "net": _money(r["income"] - spent)})
    income = sum(r["income"] for r in table)
    expenses = sum(r["expenses"] for r in table)
    return {
        "period": {"from": first.isoformat(), "to": (after - timedelta(days=1)).isoformat()},
        "subject": first.isoformat()[:7],
        "stats": [_stat("income", income), _stat("expenses", expenses), _stat("net", income - expenses),
                  _stat("unpaid_suppliers", unpaid)],
        "chart": {"type": "bar", "x": "date", "series": ["income", "expenses"], "stacked": False, "money": True,
                  "data": table},
        "columns": [{"key": "date"}, {"key": "income", "money": True}, {"key": "stock_bought", "money": True},
                    {"key": "discounts", "money": True}, {"key": "expenses", "money": True}, {"key": "net", "money": True}],
        "rows": [r for r in table[::-1] if r["income"] or r["expenses"]][:MAX_ROWS],
        # For the AI and the table's reader: where the income came from, and money collected on old credit.
        "breakdown": {"cash_sales": _money(split["cash"]), "upi_sales": _money(split["upi"]),
                      "credit_sales": _money(split["credit"]), "credit_collected": _money(collected)},
    }


# What a worker did, from the activity log: money entries and the rest.
WORK = {"sale": "sales", "credit": "credit", "payment": "payments", "discount": "payments", "customer_added": "customers",
        "note_added": "notes", "product_added": "products", "product_changed": "products"}


def _team(session: Session) -> list[User]:
    return [u for u in session.exec(select(User)).all() if u.status == "active"]


def workers(session: Session, params: dict) -> dict:
    start, end = _span(params)
    done = session.exec(select(Activity).where(*_between(Activity, start, end))).all()
    rows = []
    for person in _team(session):
        mine = [a for a in done if a.user_id == person.id]
        row = {"name": person.name, "role": person.role, "sales": 0, "credit": 0, "payments": 0, "customers": 0,
               "notes": 0, "products": 0, "rupees": 0.0,
               "last_seen": max((a.created_at for a in mine), default=None)}
        for a in mine:
            if a.action in WORK:
                row[WORK[a.action]] += 1
                if isinstance(a.detail.get("amount"), (int, float)) and a.action in ("sale", "credit", "payment"):
                    row["rupees"] += a.detail["amount"]
        row["entries"] = sum(row[k] for k in ("sales", "credit", "payments", "customers", "notes", "products"))
        row["rupees"] = _money(row["rupees"])
        row["last_seen"] = row["last_seen"].isoformat(timespec="minutes").replace("T", " ") if row["last_seen"] else ""
        rows.append(row)
    rows.sort(key=lambda r: -r["entries"])
    busiest = rows[0] if rows and rows[0]["entries"] else None
    return {
        "period": {"from": start.isoformat(), "to": end.isoformat()},
        "stats": [_stat("team", len(rows), money=False), _stat("entries", sum(r["entries"] for r in rows), money=False),
                  _stat("rupees", sum(r["rupees"] for r in rows)),
                  _stat("busiest", busiest["name"] if busiest else "-", money=False)],
        "chart": {"type": "bar", "x": "name", "series": ["sales", "credit", "payments"], "stacked": True, "rows": 10,
                  "money": False} if rows else None,
        "columns": [{"key": "name"}, {"key": "role"}, {"key": "entries"}, {"key": "sales"}, {"key": "credit"},
                    {"key": "payments"}, {"key": "rupees", "money": True}, {"key": "last_seen"}],
        "rows": rows,
    }


def worker(session: Session, params: dict) -> dict:
    team = {u.id: u for u in _team(session)}
    found = _find(params.get("worker") or params.get("customer") or "", {i: u.name for i, u in team.items()})
    if found is None:
        raise ViewError("no_worker", name=params.get("worker") or "")
    person = team[found]
    start, end = _span(params)
    mine = sorted(session.exec(select(Activity).where(Activity.user_id == found, *_between(Activity, start, end))).all(),
                  key=lambda a: a.created_at, reverse=True)
    days = {(start + timedelta(days=d)).isoformat(): {"date": (start + timedelta(days=d)).isoformat(), "entries": 0}
            for d in range((end - start).days + 1)}
    for a in mine:
        if a.action in WORK:
            days[a.created_at.date().isoformat()]["entries"] += 1
    money = [a for a in mine if a.action in ("sale", "credit", "payment") and isinstance(a.detail.get("amount"), (int, float))]
    return {
        "subject": person.name,
        "period": {"from": start.isoformat(), "to": end.isoformat()},
        "stats": [_stat("role", person.role, money=False),
                  _stat("entries", sum(1 for a in mine if a.action in WORK), money=False),
                  _stat("rupees", sum(a.detail["amount"] for a in money)),
                  _stat("last_seen", mine[0].created_at.isoformat(timespec="minutes").replace("T", " ") if mine else "-", money=False)],
        "chart": {"type": "bar", "x": "date", "series": ["entries"], "stacked": False, "money": False,
                  "data": list(days.values())},
        "columns": [{"key": "date"}, {"key": "action"}, {"key": "detail"}],
        "rows": [{"date": a.created_at.isoformat(timespec="minutes").replace("T", " "), "action": a.action,
                  "detail": ", ".join(f"{k} {v}" for k, v in a.detail.items() if k not in ("phone",))[:120]}
                 for a in mine[:MAX_ROWS]],
    }


BUILDERS = {"sales_by_month": sales_by_month, "sales_by_day": sales_by_day, "customers": customers,
            "customer": customer, "credit_by_month": credit_by_month, "products": products, "product": product,
            "notes": notes, "orders": orders, "workers": workers, "worker": worker,
            "income_expense": income_expense}


ALL_VIEWS = VIEWS + ["custom", "analysis"]


def build_view(session: Session, name: str, params: Optional[dict] = None) -> dict:
    params = {k: v for k, v in (params or {}).items() if v not in (None, "")}
    if name == "custom":  # a chart the AI described with the safe form in app.agent.custom
        from .agent.custom import Custom, NotPossible, compute

        try:
            return compute(session, Custom.model_validate_json(params.get("spec") or "{}"))
        except NotPossible as problem:
            raise ViewError("not_possible", detail=str(problem))
        except ValueError:
            raise ViewError("bad_spec")
    if name == "analysis":  # the data analyst's own query, run again on today's books
        import sqlite3

        from .agent.analyst import Refused, rebuild

        try:
            return rebuild(session, params)
        except (Refused, sqlite3.Error, ValueError):
            raise ViewError("bad_spec")
    if name not in BUILDERS:
        raise ViewError("no_view", name=name)
    view = BUILDERS[name](session, params)
    return {"view": name, "params": params, "subject": view.pop("subject", None), "phone": view.pop("phone", ""),
            **view}


def for_the_ai(view: dict) -> dict:
    """What the AI is told: the same figures without phone numbers, and fewer rows to keep it short."""
    columns = [c["key"] for c in view["columns"] if not c.get("private")]
    return {
        "view": view["view"], "subject": view.get("subject"), "period": view.get("period"),
        **({"answer": view["answer"]} if view.get("answer") else {}),
        "stats": {s["key"]: s["value"] for s in view["stats"]},
        "rows": [{k: r.get(k) for k in columns} for r in view["rows"][:15]],
        "rows_on_screen": len(view["rows"]),
        **({"breakdown": view["breakdown"]} if view.get("breakdown") else {}),
    }
