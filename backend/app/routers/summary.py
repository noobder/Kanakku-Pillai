from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends
from sqlmodel import Session, select

from ..db import get_session
from ..models import Customer, Item, Sale, Transaction
from .customers import balance_of

router = APIRouter(prefix="/summary", tags=["summary"])

def sales_between(session: Session, start: datetime, end: datetime) -> list[Sale]:
    return session.exec(select(Sale).where(Sale.created_at >= start, Sale.created_at < end)).all()


def split(sales: list[Sale]) -> dict:
    by_mode = {mode: round(sum(s.amount for s in sales if s.mode == mode), 2)
               for mode in ("cash", "upi", "credit")}
    return {"total": round(sum(by_mode.values()), 2), **by_mode}


@router.get("/today")
def today_summary(session: Session = Depends(get_session)):
    start = datetime.combine(date.today(), time.min)
    end = start + timedelta(days=1)
    sales = sales_between(session, start, end)
    txns = session.exec(select(Transaction).where(Transaction.created_at >= start,
                                                  Transaction.created_at < end)).all()
    customers = session.exec(select(Customer)).all()
    names = {c.id: c.name for c in customers}
    item_names = {i.id: i for i in session.exec(select(Item)).all()}

    # Facts only: the screen writes each line in the chosen language.
    activity = []
    for t in txns:
        activity.append({"id": f"t{t.id}", "kind": t.type, "customer": names[t.customer_id], "mode": t.mode,
                         "item": None, "qty": None, "unit": None, "amount": t.amount,
                         "created_at": t.created_at.isoformat()})
    for s in sales:
        if s.mode == "credit":
            continue  # already listed as an udhaar transaction
        item = item_names.get(s.item_id)
        activity.append({"id": f"s{s.id}", "kind": "sale", "customer": None, "mode": s.mode,
                         "item": item.name if item else None, "qty": s.qty if item else None,
                         "unit": item.unit if item else None, "amount": s.amount,
                         "created_at": s.created_at.isoformat()})
    activity.sort(key=lambda a: a["created_at"], reverse=True)

    totals = split(sales)
    outstanding = sum(max(0, balance_of(session, c.id)) for c in customers)
    return {
        "total_sales": totals["total"],
        "cash": totals["cash"],
        "upi": totals["upi"],
        "credit": totals["credit"],
        "udhaar_given": sum(t.amount for t in txns if t.type == "udhaar"),
        "payments_collected": sum(t.amount for t in txns if t.type == "payment" and t.mode != "discount"),
        "discounts_given": sum(t.amount for t in txns if t.mode == "discount"),
        "total_outstanding": outstanding,
        "recent_activity": activity[:10],
    }


@router.get("/week")
def week_summary(session: Session = Depends(get_session)):
    days = []
    for offset in range(6, -1, -1):
        day = date.today() - timedelta(days=offset)
        start = datetime.combine(day, time.min)
        totals = split(sales_between(session, start, start + timedelta(days=1)))
        days.append({"date": day.isoformat(), **totals})
    return days
