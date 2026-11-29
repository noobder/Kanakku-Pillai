import math
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, update
from sqlmodel import Session, select

from ..db import get_session
from ..i18n import get_lang, tr, unit_name
from ..models import Item, Sale

router = APIRouter(tags=["items"])

LOW_STOCK_DAYS = 3
REORDER_DAYS = 7


class SaleIn(BaseModel):
    item_id: int
    qty: float = Field(gt=0, le=10_000, allow_inf_nan=False)
    unit: Optional[str] = None
    mode: Literal["cash", "upi"] = "cash"


def item_out(item: Item) -> dict:
    days_left = item.qty / item.avg_daily_sales if item.avg_daily_sales else None
    low = days_left is not None and days_left < LOW_STOCK_DAYS
    suggested = max(0, math.ceil(item.avg_daily_sales * REORDER_DAYS - item.qty)) if low else 0
    return {
        **item.model_dump(),
        "aliases": [a for a in item.aliases.split(",") if a],
        "days_left": None if days_left is None else round(days_left, 1),
        "low_stock": low,
        "suggested_qty": suggested,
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
    return [item_out(i) for i in session.exec(select(Item).order_by(Item.name)).all()]


@router.post("/sales", status_code=201)
def create_sale(body: SaleIn, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    item = session.get(Item, body.item_id)
    if not item:
        raise HTTPException(404, tr(lang, "item_not_found"))
    qty = units_for(item, body.qty, body.unit, lang)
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
    sale = Sale(item_id=item.id, qty=qty, amount=round(qty * item.price, 2), mode=body.mode)
    session.add(sale)
    session.commit()
    session.refresh(sale)
    session.refresh(item)
    return {"sale": sale.model_dump(mode="json"), "item": item_out(item)}
