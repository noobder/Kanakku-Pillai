"""The shop's current figures, given to the AI only to answer a question. No phone numbers."""

from sqlmodel import Session, select

from .models import Distributor, Item, Transaction
from .routers.customers import list_customers
from .routers.items import item_out
from .routers.summary import today_summary


def shop_snapshot(session: Session) -> dict:
    customers = []
    for c in list_customers(session)[:200]:
        recent = session.exec(
            select(Transaction).where(Transaction.customer_id == c["id"])
            .order_by(Transaction.created_at.desc()).limit(3)).all()
        customers.append({"name": c["name"], "owes_rupees": c["balance"], "recent": [
            {"date": t.created_at.date().isoformat(), "type": t.type, "rupees": t.amount} for t in recent]})
    distributors = {d.id: d.name for d in session.exec(select(Distributor)).all()}
    items = [item_out(i) for i in session.exec(select(Item)).all()]
    today = today_summary(session)
    today.pop("recent_activity")
    return {
        "customers": customers,
        "items": [{"name": i["name"], "stock": i["qty"], "unit": i["unit"], "price_rupees": i["price"],
                   "days_left": i["days_left"], "low_stock": i["low_stock"],
                   "distributor": distributors[i["distributor_id"]]} for i in items],
        "today_rupees": today,
    }
