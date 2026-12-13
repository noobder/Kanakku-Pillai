"""One screen's worth of "how is the shop doing, and what needs me"."""

from datetime import datetime, timedelta

from fastapi import APIRouter, Depends
from sqlmodel import Session, select

from ..auth import admin_user, master_user
from ..db import get_session
from ..models import Activity, Customer, Distributor, Item, Purchase, Transaction, User
from .customers import balance_of
from .items import item_out
from .summary import today_summary, week_summary

router = APIRouter(tags=["dashboard"])

HIGH_CREDIT = 2000
OVERDUE_DAYS = 30


def alerts_for(session: Session, user: User) -> list[dict]:
    alerts: list[dict] = []
    for item in session.exec(select(Item).where(Item.active)).all():
        info = item_out(item)
        if item.qty <= 0:
            alerts.append({"level": "high", "type": "out_of_stock", "name": item.name})
        elif info["low_stock"]:
            alerts.append({"level": "medium", "type": "low_stock", "name": item.name, "days": info["days_left"],
                           "qty": item.qty, "unit": item.unit})
    now = datetime.now()
    from .reminders import limits  # the owner's own limits (Credit > Reminders)

    rules = limits(session)
    high_credit, overdue_days = rules["remind_amount"] or HIGH_CREDIT, rules["remind_days"] or OVERDUE_DAYS
    for customer in session.exec(select(Customer)).all():
        balance = balance_of(session, customer.id)
        if balance <= 0:
            continue
        txns = session.exec(select(Transaction).where(Transaction.customer_id == customer.id)).all()
        paid = [t.created_at for t in txns if t.type == "payment"]
        since = max(paid) if paid else min(t.created_at for t in txns)
        days = (now - since).days
        if days >= overdue_days:
            alerts.append({"level": "high", "type": "overdue", "name": customer.name, "days": days, "amount": balance})
        elif balance >= high_credit:
            alerts.append({"level": "medium", "type": "high_credit", "name": customer.name, "amount": balance})
    for purchase in session.exec(select(Purchase).where(Purchase.status.in_(("rates", "draft", "received")))).all():
        supplier = session.get(Distributor, purchase.distributor_id).name
        if purchase.status == "received":
            if not purchase.paid:
                amount = round(sum(l["qty"] * (l["rate"] or 0) for l in purchase.lines), 2)
                alerts.append({"level": "medium", "type": "supplier_due", "name": supplier, "amount": amount})
        else:
            kind = "approve_order" if purchase.status == "rates" else "order_draft"
            alerts.append({"level": "high" if kind == "approve_order" else "medium", "type": kind, "name": supplier,
                           "count": len(purchase.lines)})
    if user.role == "master":
        pending = len(session.exec(select(User).where(User.status == "pending")).all())
        if pending:
            alerts.append({"level": "high", "type": "approvals", "count": pending})
        failed = len(session.exec(select(Activity).where(
            Activity.action == "login_failed", Activity.created_at > now - timedelta(days=1))).all())
        if failed >= 3:
            alerts.append({"level": "high", "type": "failed_logins", "count": failed})
    return sorted(alerts, key=lambda a: a["level"] != "high")


@router.get("/dashboard")
def dashboard(session: Session = Depends(get_session), user: User = Depends(admin_user)):
    today = today_summary(session)
    today.pop("recent_activity")
    balances = [balance_of(session, c.id) for c in session.exec(select(Customer)).all()]
    items = session.exec(select(Item).where(Item.active)).all()
    return {
        "today": today,
        "week": week_summary(session),
        "customers": len(balances),
        "customers_owing": sum(b > 0 for b in balances),
        "products": len(items),
        "stock_value": round(sum(i.qty * i.price for i in items), 2),
        "alerts": alerts_for(session, user),
    }


@router.get("/activity")
def activity(limit: int = 50, session: Session = Depends(get_session), _: User = Depends(master_user)):
    query = select(Activity).order_by(Activity.created_at.desc(), Activity.id.desc()).limit(min(max(limit, 1), 200))
    return [a.model_dump(mode="json") for a in session.exec(query).all()]
