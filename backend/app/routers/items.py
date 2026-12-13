import math
from datetime import datetime, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, update
from sqlmodel import Session, select
from sqlalchemy.orm import object_session

from ..auth import record
from ..db import get_session
from ..i18n import get_lang, tr, unit_name
from ..models import Customer, Distributor, Item, Sale, Transaction

from ..auth import current_user
from ..models import User

router = APIRouter(tags=["items"])

LOW_STOCK_DAYS = 3
REORDER_DAYS = 7
HISTORY_DAYS = 30
MIN_HISTORY_DAYS = 3  # one busy first day says nothing about the usual rate


class SaleIn(BaseModel):
    item_id: int
    qty: float = Field(gt=0, le=10_000, allow_inf_nan=False)
    unit: Optional[str] = None
    mode: Literal["cash", "upi", "credit"] = "cash"
    customer_id: Optional[int] = None  # for credit: whose account
    customer_phone: str = Field(default="", max_length=25)
    phone_token: str = Field(default="", max_length=64)  # from /otp/verify
    amount: Optional[float] = Field(default=None, gt=0, le=1_000_000, allow_inf_nan=False)  # if not the list price


def sales_rate(item: Item) -> tuple[Optional[float], float]:
    """(units sold a day, units sold in the window), from the sales book. Rate is None if too new to tell."""
    session = object_session(item)
    if session is None or item.id is None:
        return None, 0
    now = datetime.now()
    first = session.exec(select(func.min(Sale.created_at)).where(Sale.item_id == item.id)).one()
    if first is None:
        return None, 0
    since = datetime.combine(now.date() - timedelta(days=HISTORY_DAYS - 1), datetime.min.time())
    sold = float(session.exec(select(func.sum(Sale.qty)).where(Sale.item_id == item.id, Sale.created_at >= since)).one() or 0)
    days = min(HISTORY_DAYS, (now.date() - first.date()).days + 1)
    return (sold / days if days >= MIN_HISTORY_DAYS else None), sold


def item_out(item: Item, history: Optional[tuple] = None) -> dict:
    observed, sold = history or sales_rate(item)
    per_day = item.avg_daily_sales if observed is None else observed
    days_left = item.qty / per_day if per_day else None
    # Low: sold out, at the owner's warning level, or only a few days left at the usual rate.
    low = (item.qty <= 0 or (item.reorder_level > 0 and item.qty <= item.reorder_level)
           or (days_left is not None and days_left < LOW_STOCK_DAYS))
    wanted = max(per_day * REORDER_DAYS, item.reorder_level * 2)
    suggested = max(0, math.ceil(wanted - item.qty)) if low else 0
    if low and not suggested:
        suggested = item.case_size
    return {
        **item.model_dump(),
        "aliases": [a for a in item.aliases.split(",") if a],
        "days_left": None if days_left is None else round(days_left, 1),
        "low_stock": low,
        "suggested_qty": suggested,
        "per_day": round(per_day, 2),
        "rate_from": "typed" if observed is None else "sales",
        "sold_30": round(sold, 2),
        "runs_out_on": None if days_left is None or days_left > 365 else (datetime.now() + timedelta(days=days_left)).date().isoformat(),
    }


COUNTED = {"packet", "piece"}


def units_for(item: Item, qty: float, unit: Optional[str], lang: str = "en") -> float:
    """Convert a spoken quantity into the item's own stock unit, or refuse."""
    if unit is None or unit == item.unit or (unit in COUNTED and item.unit in COUNTED):
        return qty
    if unit == "case":
        return qty * item.case_size
    if unit == "dozen" and item.unit in COUNTED:
        return qty * 12
    if unit == "g" and item.unit == "kg":
        return qty / 1000
    raise HTTPException(400, tr(lang, "wrong_unit", item=item.name, unit=unit_name(item.unit, lang),
                                asked=unit_name(unit[:20], lang)))


@router.get("/items")
def list_items(session: Session = Depends(get_session)):
    suppliers = {d.id: d.name for d in session.exec(select(Distributor)).all()}
    items = session.exec(select(Item).where(Item.active).order_by(Item.name)).all()
    return [{**item_out(i), "distributor_name": suppliers.get(i.distributor_id, "")} for i in items]


def after_sale(session: Session, item: Item, qty: float) -> None:
    session.refresh(item)
    # Note the moment a product runs low or sells out, so the master sees it in the log.
    before = Item(**{**item.model_dump(), "qty": item.qty + qty})
    if item_out(item)["low_stock"]:
        from .purchases import draft_for_low_stock  # imported here: purchases uses this module

        draft_for_low_stock(session, [item])
    if item.qty <= 0:
        record(session, "sold_out", item=item.name)
    elif item_out(item)["low_stock"] and not item_out(before, sales_rate(item))["low_stock"]:
        record(session, "stock_low", item=item.name, left=item.qty, unit=item.unit)


def bought_line(item: Item, qty: float, amount: float) -> dict:
    """One product of a credit entry, with the rate charged, kept on the entry itself."""
    return {"item_id": item.id, "name": item.name, "qty": qty, "unit": item.unit,
            "rate": round(amount / qty, 2) if qty else item.price, "amount": amount}


class BillLine(BaseModel):
    item_id: int
    qty: float = Field(gt=0, le=100_000)
    unit: Optional[str] = None


class BillIn(BaseModel):
    lines: list[BillLine] = Field(min_length=1, max_length=50)
    mode: Literal["cash", "upi", "credit"]
    customer_id: Optional[int] = None
    customer_name: str = Field(default="", max_length=60)  # a first-time customer
    customer_phone: str = Field(default="", max_length=25)
    phone_token: str = Field(default="", max_length=64)  # from /otp/verify
    note: str = Field(default="", max_length=60)  # e.g. "Online order #4", kept on the sales and the credit entry


@router.post("/bills", status_code=201)
def create_bill(body: BillIn, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    """Several products for one customer: all of it is saved, or none. Prices come from the product list."""
    from .customers import khata_phone  # imported here: customers imports the parser, which imports this

    customer = None
    if body.mode == "credit":
        name = " ".join(body.customer_name.split())
        if body.customer_id:
            customer = session.get(Customer, body.customer_id)
        elif name:
            customer = Customer(name=name)
            session.add(customer)
            session.flush()
        if not customer:
            raise HTTPException(404, tr(lang, "customer_not_found"))
        khata_phone(session, customer, body.customer_phone, lang, body.phone_token)
    total, parts, sold, bought = 0.0, [], [], []
    for line in body.lines:
        item = session.get(Item, line.item_id)
        if not item or not item.active:
            raise HTTPException(404, tr(lang, "item_not_found"))
        qty = units_for(item, line.qty, line.unit, lang)
        taken = session.exec(update(Item).where(Item.id == item.id, Item.qty >= qty)
                             .values(qty=func.round(Item.qty - qty, 3))
                             .execution_options(synchronize_session=False))
        if taken.rowcount != 1:
            message = tr(lang, "not_enough_stock", qty=f"{item.qty:g}", unit=unit_name(item.unit, lang), item=item.name)
            session.rollback()
            raise HTTPException(400, message)
        amount = round(qty * item.price, 2)
        session.add(Sale(item_id=item.id, qty=qty, amount=amount, mode=body.mode,
                         note=f"Udhaar: {customer.name}" if customer else body.note))
        record(session, "sale", item=item.name, qty=qty, unit=item.unit, amount=amount, mode=body.mode)
        total = round(total + amount, 2)
        parts.append(f"{qty:g} {item.unit} {item.name}")
        bought.append(bought_line(item, qty, amount))
        sold.append((item, qty))
    if customer:
        what = ", ".join(parts)
        session.add(Transaction(customer_id=customer.id, type="udhaar", amount=total,
                                note=(f"{body.note}: {what}" if body.note else what)[:200],
                                lines=bought))
        record(session, "credit", customer=customer.name, amount=total)
    for item, qty in sold:
        after_sale(session, item, qty)
    session.commit()
    return {"total": total, "customer_id": customer.id if customer else None,
            "items": [item_out(item) for item, _ in sold]}


@router.post("/sales", status_code=201)
def create_sale(body: SaleIn, session: Session = Depends(get_session), lang: str = Depends(get_lang),
                who: User = Depends(current_user)):
    item = session.get(Item, body.item_id)
    if not item:
        raise HTTPException(404, tr(lang, "item_not_found"))
    qty = units_for(item, body.qty, body.unit, lang)
    if who.role == "employee" and body.amount and abs(body.amount - round(qty * item.price, 2)) > 0.01:
        raise HTTPException(403, tr(lang, "admin_only"))  # a worker cannot choose the price
    customer = None
    if body.mode == "credit":
        from .customers import khata_phone  # imported here: customers imports the parser, which imports this

        customer = session.get(Customer, body.customer_id) if body.customer_id else None
        if not customer:
            raise HTTPException(404, tr(lang, "customer_not_found"))
        khata_phone(session, customer, body.customer_phone, lang, body.phone_token)
    # Check and subtract in one statement, so simultaneous sales cannot overwrite each other.
    taken = session.exec(
        update(Item)
        .where(Item.id == item.id, Item.qty >= qty)
        .values(qty=func.round(Item.qty - qty, 3))
        .execution_options(synchronize_session=False)
    )
    if taken.rowcount != 1:
        session.rollback()
        session.refresh(item)
        raise HTTPException(400, tr(lang, "not_enough_stock", qty=f"{item.qty:g}", unit=unit_name(item.unit, lang),
                                    item=item.name))
    sale = Sale(item_id=item.id, qty=qty, amount=body.amount or round(qty * item.price, 2), mode=body.mode)
    session.add(sale)
    if customer:
        sale.note = f"Udhaar: {customer.name}"
        session.add(Transaction(customer_id=customer.id, type="udhaar", amount=sale.amount, note=f"{qty:g} {item.unit} {item.name}",
                                lines=[bought_line(item, qty, sale.amount)]))
        record(session, "credit", customer=customer.name, amount=sale.amount)
    record(session, "sale", item=item.name, qty=qty, unit=item.unit, amount=sale.amount, mode=sale.mode)
    after_sale(session, item, qty)
    session.commit()
    session.refresh(sale)
    session.refresh(item)
    return {"sale": sale.model_dump(mode="json"), "item": item_out(item)}
