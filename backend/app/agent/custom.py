"""A chart nobody built in advance ("sales by weekday", "credit per worker this month"), made safely.

The AI only fills in this small form. The figures are added up here, from the books, by fixed code: the AI never
writes SQL or code, and cannot ask for anything the form does not offer (phone numbers are not on it).
"""

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from typing import Literal, Optional

from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..models import Activity, Customer, Item, Sale, Transaction, User

Measure = Literal["sales", "cash_sales", "upi_sales", "credit_sales", "quantity_sold", "number_of_sales",
                  "credit_given", "payments_received", "discounts"]
GroupBy = Literal["day", "week", "month", "weekday", "hour", "product", "customer", "payment_mode", "worker"]

SALE_MEASURES = {"sales", "cash_sales", "upi_sales", "credit_sales", "quantity_sold", "number_of_sales"}
ENTRY_MEASURES = {"credit_given", "payments_received", "discounts"}
# What a worker's activity line is called for each measure.
WORKER_ACTIONS = {"sales": "sale", "number_of_sales": "sale", "credit_given": "credit", "payments_received": "payment",
                  "discounts": "discount"}
WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


class Custom(BaseModel):
    """A chart of one measure, grouped one way, for a date range and optionally one customer, product or worker."""

    title: str = Field(max_length=80, description="Short title for the screen, in the owner's language")
    measure: Measure
    group_by: GroupBy
    from_date: Optional[str] = Field(default=None, description="YYYY-MM-DD; default 30 days ago")
    to_date: Optional[str] = Field(default=None, description="YYYY-MM-DD; default today")
    customer: Optional[str] = None
    item: Optional[str] = None
    worker: Optional[str] = None
    top: int = Field(default=12, ge=1, le=31, description="Most groups to show (names), biggest first")
    chart: Literal["bar", "line"] = "bar"


class NotPossible(ValueError):
    """The form asks for something the books cannot answer, such as credit per product."""


def _range(spec: Custom) -> tuple[date, date]:
    today = date.today()
    try:
        end = date.fromisoformat(spec.to_date) if spec.to_date else today
        start = date.fromisoformat(spec.from_date) if spec.from_date else end - timedelta(days=29)
    except ValueError:
        raise NotPossible("Dates must be YYYY-MM-DD.")
    if start > end:
        start, end = end, start
    return max(start, end - timedelta(days=366)), end


def _same(a: str, b: str) -> bool:
    a, b = a.strip().casefold(), b.strip().casefold()
    return a == b or a in b.split() or b.startswith(a)


def _key(group_by: str, when: datetime) -> str:
    if group_by == "day":
        return when.date().isoformat()
    if group_by == "week":
        return (when.date() - timedelta(days=when.weekday())).isoformat()
    if group_by == "month":
        return when.date().isoformat()[:7]
    if group_by == "weekday":
        return WEEKDAYS[when.weekday()]
    return f"{when.hour:02d}:00"


def compute(session: Session, spec: Custom) -> dict:
    """The chart as a view (same shape as app.views), or NotPossible with the reason."""
    start, end = _range(spec)
    low, high = datetime.combine(start, time.min), datetime.combine(end, time.max)
    facts: list[tuple[str, float]] = []  # (group, value)
    timely = spec.group_by in ("day", "week", "month", "weekday", "hour")

    if spec.group_by == "worker":
        action = WORKER_ACTIONS.get(spec.measure)
        if not action:
            raise NotPossible("Workers can be compared on sales, credit, payments or discounts.")
        names = {u.id: u.name for u in session.exec(select(User)).all()}
        for a in session.exec(select(Activity).where(Activity.action == action, Activity.created_at >= low,
                                                     Activity.created_at <= high)).all():
            who = names.get(a.user_id, a.user_name)
            if spec.worker and not _same(spec.worker, who):
                continue
            amount = a.detail.get("amount")
            facts.append((who, 1.0 if spec.measure == "number_of_sales" else float(amount or 0)))
    elif spec.measure in SALE_MEASURES:
        if spec.group_by == "customer":
            raise NotPossible("Sales are not recorded per customer; credit and payments are.")
        if spec.customer:
            raise NotPossible("Sales are not recorded per customer; ask for credit given to them instead.")
        items = {i.id: i.name for i in session.exec(select(Item)).all()}
        mode = {"cash_sales": "cash", "upi_sales": "upi", "credit_sales": "credit"}.get(spec.measure)
        for s in session.exec(select(Sale).where(Sale.created_at >= low, Sale.created_at <= high)).all():
            product = items.get(s.item_id, "Other")
            if (mode and s.mode != mode) or (spec.item and not _same(spec.item, product)):
                continue
            value = s.qty if spec.measure == "quantity_sold" else 1.0 if spec.measure == "number_of_sales" else s.amount
            group = (product if spec.group_by == "product" else s.mode if spec.group_by == "payment_mode"
                     else _key(spec.group_by, s.created_at))
            facts.append((group, value))
    else:
        if spec.group_by == "product" or spec.item:
            raise NotPossible("Credit and payments are recorded per customer, not per product.")
        names = {c.id: c.name for c in session.exec(select(Customer)).all()}
        for t in session.exec(select(Transaction).where(Transaction.created_at >= low,
                                                        Transaction.created_at <= high)).all():
            kind = "credit_given" if t.type == "udhaar" else "discounts" if t.mode == "discount" else "payments_received"
            who = names.get(t.customer_id, "?")
            if kind != spec.measure or (spec.customer and not _same(spec.customer, who)):
                continue
            group = (who if spec.group_by == "customer" else (t.mode or "credit") if spec.group_by == "payment_mode"
                     else _key(spec.group_by, t.created_at))
            facts.append((group, t.amount))

    totals: dict[str, float] = defaultdict(float)
    if spec.group_by == "day":  # every day shows, even a day with nothing
        for d in range((end - start).days + 1):
            totals[(start + timedelta(days=d)).isoformat()] = 0.0
    if spec.group_by == "weekday":
        for day in WEEKDAYS:
            totals[day] = 0.0
    for group, value in facts:
        totals[group] += value

    money = spec.measure not in ("quantity_sold", "number_of_sales")
    rows = [{"label": k, "value": round(v, 2)} for k, v in totals.items()]
    if spec.group_by == "weekday":
        rows.sort(key=lambda r: WEEKDAYS.index(r["label"]))
    elif timely:
        rows.sort(key=lambda r: r["label"])
    else:
        rows = sorted(rows, key=lambda r: -r["value"])[: spec.top]
    total = round(sum(totals.values()), 2)
    biggest = max(rows, key=lambda r: r["value"]) if rows else None
    stat = lambda key, value, is_money=money: {"key": key, "value": value, "money": is_money}  # noqa: E731
    return {
        "view": "custom",
        "params": {"spec": spec.model_dump_json(exclude_none=True)},
        "subject": spec.title,
        "phone": "",
        "period": {"from": start.isoformat(), "to": end.isoformat()},
        "stats": [stat("total", total), stat("groups", len([r for r in rows if r["value"]]), False),
                  stat("average", round(total / len(rows), 2) if rows else 0),
                  stat("biggest", biggest["label"] if biggest and biggest["value"] else "-", False)],
        "chart": {"type": spec.chart if timely else "bar", "x": "label", "series": ["value"], "stacked": False,
                  "money": money, "name": spec.measure, "data": rows} if rows else None,
        "columns": [{"key": "label"}, {"key": spec.measure, "money": money}],
        "rows": [{"label": r["label"], spec.measure: r["value"]} for r in (rows[::-1] if timely else rows)],
    }
