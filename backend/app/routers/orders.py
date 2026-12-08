from typing import Literal, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..auth import record
from ..db import get_session
from ..i18n import ORDER_MESSAGE, get_lang, tr, unit_name
from ..models import Distributor, Item, Order
from .items import units_for

router = APIRouter(tags=["orders"])


class LineIn(BaseModel):
    item_id: int
    qty: float = Field(gt=0, le=10_000, allow_inf_nan=False)
    unit: Optional[str] = None


class OrderIn(BaseModel):
    lines: list[LineIn] = Field(min_length=1, max_length=50)


class OrderPatch(BaseModel):
    status: Literal["Sent", "Delivered"]


def whatsapp_url(distributor: Distributor, lines: list[dict], lang: str) -> str:
    body = "\n".join(f"- {line['name']}: {line['qty']:g} {unit_name(line['unit'], lang)}" for line in lines)
    message = ORDER_MESSAGE[lang].format(name=distributor.name, lines=body)
    return f"https://wa.me/{distributor.phone}?text={quote(message)}"


def order_out(session: Session, order: Order, lang: str) -> dict:
    distributor = session.get(Distributor, order.distributor_id)
    return {
        **order.model_dump(mode="json"),
        "distributor_name": distributor.name,
        "whatsapp_url": whatsapp_url(distributor, order.lines, lang),
    }


@router.get("/distributors")
def list_distributors(session: Session = Depends(get_session)):
    items = session.exec(select(Item).where(Item.active).order_by(Item.name)).all()
    return [
        {**d.model_dump(), "items": [i.name for i in items if i.distributor_id == d.id]}
        for d in session.exec(select(Distributor).order_by(Distributor.id)).all()
    ]


@router.get("/orders")
def list_orders(session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    query = select(Order).order_by(Order.created_at.desc(), Order.id.desc())
    return [order_out(session, o, lang) for o in session.exec(query).all()]


@router.post("/orders", status_code=201)
def create_orders(body: OrderIn, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    """One order per distributor that supplies the requested items."""
    grouped: dict[int, dict[tuple[int, str], dict]] = {}
    for line in body.lines:
        item = session.get(Item, line.item_id)
        if not item:
            raise HTTPException(404, tr(lang, "item_not_found"))
        units_for(item, line.qty, line.unit, lang)  # refuses units that make no sense
        unit = line.unit or item.unit
        lines = grouped.setdefault(item.distributor_id, {})
        entry = lines.setdefault((item.id, unit), {"item_id": item.id, "name": item.name, "qty": 0, "unit": unit})
        entry["qty"] += line.qty  # the same item said twice becomes one line
    orders = [Order(distributor_id=d, lines=list(lines.values())) for d, lines in grouped.items()]
    session.add_all(orders)
    record(session, "order", items=[f"{line['name']} {line['qty']:g} {line['unit']}" for o in orders for line in o.lines])
    session.commit()
    return [order_out(session, o, lang) for o in orders]


@router.patch("/orders/{order_id}")
def update_order(order_id: int, body: OrderPatch, session: Session = Depends(get_session),
                 lang: str = Depends(get_lang)):
    order = session.get(Order, order_id)
    if not order:
        raise HTTPException(404, tr(lang, "order_not_found"))
    order.status = body.status
    session.add(order)
    record(session, "order_status", status=body.status, order=order.id)
    session.commit()
    session.refresh(order)
    return order_out(session, order, lang)
