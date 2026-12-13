"""Restocking: salespeople, and orders that move step by step with the owner in charge.

    draft -> rates (prices noted) -> approved (by the owner) -> confirmed (with the salesperson) -> received
                                                                                         (or cancelled)

Nothing here sends money or places a call by itself. Receiving the goods adds them to stock, once.
"""

import re
import threading
from datetime import datetime
from typing import Literal, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, update
from sqlmodel import Session, select

from ..auth import admin_user, current_user, record
from ..db import get_session
from ..i18n import get_lang, tr, unit_name
from ..models import Distributor, Item, Purchase, SupplierEntry
from .items import item_out, units_for

router = APIRouter(tags=["restock"], dependencies=[Depends(admin_user)])

OPEN = ("draft", "rates", "approved", "confirmed")
EDITABLE = ("draft", "rates", "approved")
NEXT = {"draft": {"approved", "cancelled"}, "rates": {"approved", "cancelled"}, "approved": {"confirmed", "cancelled"},
        "confirmed": {"received", "cancelled"}, "received": set(), "cancelled": set()}
_receiving = threading.Lock()  # goods must not be added to stock twice

ASK_RATES = {
    "en": "Hello {name},\nPlease tell me today's rate and availability for:\n{lines}\nThank you.",
    "hi": "नमस्ते {name},\nइन सामान का आज का रेट और उपलब्धता बताइए:\n{lines}\nधन्यवाद।",
    "ta": "வணக்கம் {name},\nஇந்தப் பொருள்களின் இன்றைய விலையும் இருப்பும் சொல்லுங்கள்:\n{lines}\nநன்றி.",
}
CONFIRM_ORDER = {
    "en": "Hello {name},\nI confirm this order:\n{lines}\nTotal: Rs {total}\nPayment: {payment}\nPlease send it. Thank you.",
    "hi": "नमस्ते {name},\nयह ऑर्डर पक्का है:\n{lines}\nकुल: Rs {total}\nभुगतान: {payment}\nकृपया भेज दीजिए। धन्यवाद।",
    "ta": "வணக்கம் {name},\nஇந்த ஆர்டர் உறுதி:\n{lines}\nமொத்தம்: Rs {total}\nபணம்: {payment}\nஅனுப்புங்கள். நன்றி.",
}
PAYMENT = {"en": {"upi": "UPI now", "later": "later"}, "hi": {"upi": "अभी UPI से", "later": "बाद में"},
           "ta": {"upi": "இப்போது UPI", "later": "பிறகு"}}


class SupplierIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    phone: str = Field(default="", max_length=25)
    upi_id: str = Field(default="", max_length=80)
    item_ids: list[int] = Field(default_factory=list, max_length=500)  # products they supply from now on


class LineIn(BaseModel):
    item_id: int
    qty: float = Field(gt=0, le=100_000, allow_inf_nan=False)
    unit: Optional[str] = None
    rate: Optional[float] = Field(default=None, gt=0, le=1_000_000, allow_inf_nan=False)  # price per ordered unit
    note: str = Field(default="", max_length=120)


class PurchaseIn(BaseModel):
    supplier_id: int
    lines: list[LineIn] = Field(min_length=1, max_length=50)


class PurchaseChange(BaseModel):
    lines: Optional[list[LineIn]] = Field(default=None, min_length=1, max_length=50)
    status: Optional[Literal["approved", "confirmed", "received", "cancelled"]] = None
    pay_mode: Optional[Literal["upi", "later"]] = None
    paid: Optional[bool] = None


def clean_supplier(body: SupplierIn, lang: str) -> dict:
    digits = re.sub(r"\D", "", body.phone)
    if body.phone.strip() and not 10 <= len(digits) <= 15:
        raise HTTPException(400, tr(lang, "bad_phone"))
    if len(digits) == 10:
        digits = "91" + digits
    upi = body.upi_id.strip()
    if upi and not re.fullmatch(r"[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9.-]{1,20}", upi):
        raise HTTPException(400, tr(lang, "bad_upi"))
    name = " ".join(body.name.split())
    if not name:
        raise HTTPException(400, tr(lang, "bad_name"))
    return {"name": name, "phone": digits, "upi_id": upi}


def owed_to(session: Session, supplier_id: int) -> float:
    """What the shop owes this vendor: goods bought minus money paid. Never stored."""
    entries = session.exec(select(SupplierEntry).where(SupplierEntry.distributor_id == supplier_id)).all()
    return round(sum(e.amount if e.type == "bill" else -e.amount for e in entries), 2)


def supplier_out(session: Session, supplier: Distributor) -> dict:
    items = session.exec(select(Item).where(Item.distributor_id == supplier.id, Item.active).order_by(Item.name)).all()
    return {**supplier.model_dump(), "items": [i.name for i in items], "item_ids": [i.id for i in items],
            "owed": owed_to(session, supplier.id)}


def add_entry(session: Session, supplier: Distributor, kind: str, amount: float, **fields) -> SupplierEntry:
    """One line in the shop's account with a vendor. The caller commits."""
    user_name = session.info.get("user", (None, "system"))[1]
    entry = SupplierEntry(distributor_id=supplier.id, type=kind, amount=round(amount, 2), user_name=user_name, **fields)
    session.add(entry)
    record(session, "supplier_bill" if kind == "bill" else "supplier_payment", supplier=supplier.name,
           amount=round(amount, 2))
    return entry


def take_over(session: Session, supplier: Distributor, item_ids: list[int], lang: str) -> None:
    """These products are bought from this salesperson from now on."""
    for item_id in set(item_ids):
        item = session.get(Item, item_id)
        if not item:
            raise HTTPException(404, tr(lang, "item_not_found"))
        item.distributor_id = supplier.id
        session.add(item)


@router.get("/suppliers")
def list_suppliers(session: Session = Depends(get_session)):
    return [supplier_out(session, s) for s in session.exec(select(Distributor).order_by(Distributor.name)).all()]


@router.post("/suppliers", status_code=201)
def add_supplier(body: SupplierIn, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    values = clean_supplier(body, lang)
    if any(s.name.lower() == values["name"].lower() for s in session.exec(select(Distributor)).all()):
        raise HTTPException(409, tr(lang, "name_taken"))
    supplier = Distributor(**values)
    session.add(supplier)
    session.flush()
    take_over(session, supplier, body.item_ids, lang)
    record(session, "supplier_saved", name=values["name"])
    session.commit()
    session.refresh(supplier)
    return supplier_out(session, supplier)


@router.patch("/suppliers/{supplier_id}")
def change_supplier(supplier_id: int, body: SupplierIn, session: Session = Depends(get_session),
                    lang: str = Depends(get_lang)):
    supplier = session.get(Distributor, supplier_id)
    if not supplier:
        raise HTTPException(404, tr(lang, "target_not_found"))
    for key, value in clean_supplier(body, lang).items():
        setattr(supplier, key, value)
    take_over(session, supplier, body.item_ids, lang)
    session.add(supplier)
    record(session, "supplier_saved", name=supplier.name)
    session.commit()
    session.refresh(supplier)
    return supplier_out(session, supplier)


def build_lines(session: Session, lines: list[LineIn], lang: str) -> list[dict]:
    result = []
    for line in lines:
        item = session.get(Item, line.item_id)
        if not item or not item.active:
            raise HTTPException(404, tr(lang, "item_not_found"))
        units_for(item, line.qty, line.unit, lang)  # refuses units that make no sense
        result.append({"item_id": item.id, "name": item.name, "qty": line.qty, "unit": line.unit or item.unit,
                       "rate": line.rate, "note": line.note.strip()})
    return result


def total_of(lines: list[dict]) -> float:
    return round(sum(line["qty"] * (line["rate"] or 0) for line in lines), 2)


def purchase_out(session: Session, purchase: Purchase, lang: str) -> dict:
    supplier = session.get(Distributor, purchase.distributor_id)
    total = total_of(purchase.lines)

    def listed(with_rate: bool) -> str:
        return "\n".join(
            f"- {line['name']}: {line['qty']:g} {unit_name(line['unit'], lang)}"
            + (f" @ Rs {line['rate']:g}" if with_rate and line["rate"] else "") for line in purchase.lines)

    def whatsapp(text: str) -> str:
        return f"https://wa.me/{supplier.phone}?text={quote(text)}"

    upi_link = None
    if supplier.upi_id and total > 0:
        upi_link = (f"upi://pay?pa={quote(supplier.upi_id)}&pn={quote(supplier.name)}&am={total:.2f}&cu=INR"
                    f"&tn={quote(f'Order {purchase.id}')}")
    return {
        **purchase.model_dump(mode="json"),
        "supplier": {"id": supplier.id, "name": supplier.name, "phone": supplier.phone, "upi_id": supplier.upi_id},
        "total": total,
        "upi_link": upi_link,
        "ask_rates_url": whatsapp(ASK_RATES[lang].format(name=supplier.name, lines=listed(False))),
        "confirm_url": whatsapp(CONFIRM_ORDER[lang].format(
            name=supplier.name, lines=listed(True), total=f"{total:g}",
            payment=PAYMENT[lang].get(purchase.pay_mode or "later"))),
    }


def draft_for_low_stock(session: Session, items: list[Item]) -> int:
    """Put low items that are not already on order into a draft per salesperson."""
    open_purchases = session.exec(select(Purchase).where(Purchase.status.in_(OPEN))).all()
    ordered = {line["item_id"] for p in open_purchases for line in p.lines}
    added = 0
    for item in items:
        info = item_out(item)
        if not item.active or not info["low_stock"] or item.id in ordered:
            continue
        line = {"item_id": item.id, "name": item.name, "qty": info["suggested_qty"], "unit": item.unit,
                "rate": None, "note": ""}
        draft = next((p for p in open_purchases
                      if p.distributor_id == item.distributor_id and p.status == "draft"), None)
        if draft:
            draft.lines = [*draft.lines, line]
        else:
            draft = Purchase(distributor_id=item.distributor_id, lines=[line], source="auto")
            open_purchases.append(draft)
        session.add(draft)
        added += 1
        record(session, "restock_drafted", item=item.name)
    return added


@router.get("/purchases")
def list_purchases(session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    query = select(Purchase).order_by(Purchase.created_at.desc(), Purchase.id.desc()).limit(100)
    return [purchase_out(session, p, lang) for p in session.exec(query).all()]


@router.post("/purchases/check-stock")
def check_stock(session: Session = Depends(get_session)):
    added = draft_for_low_stock(session, session.exec(select(Item).where(Item.active)).all())
    session.commit()
    return {"added": added}


@router.post("/purchases", status_code=201)
def create_purchase(body: PurchaseIn, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    if not session.get(Distributor, body.supplier_id):
        raise HTTPException(404, tr(lang, "target_not_found"))
    purchase = Purchase(distributor_id=body.supplier_id, lines=build_lines(session, body.lines, lang))
    session.add(purchase)
    record(session, "restock_drafted", item=", ".join(line["name"] for line in purchase.lines))
    session.commit()
    session.refresh(purchase)
    return purchase_out(session, purchase, lang)


@router.patch("/purchases/{purchase_id}")
def change_purchase(purchase_id: int, body: PurchaseChange, session: Session = Depends(get_session),
                    lang: str = Depends(get_lang)):
    with _receiving:
        purchase = session.get(Purchase, purchase_id)
        if not purchase:
            raise HTTPException(404, tr(lang, "order_not_found"))
        if body.lines is not None:
            if purchase.status not in EDITABLE:
                raise HTTPException(409, tr(lang, "order_locked"))
            purchase.lines = build_lines(session, body.lines, lang)
            # Any edit needs the owner's approval again.
            purchase.status = "rates" if all(line["rate"] for line in purchase.lines) else "draft"
        if body.pay_mode is not None:
            purchase.pay_mode = body.pay_mode
        if body.paid is not None:
            if purchase.status not in ("confirmed", "received"):
                raise HTTPException(409, tr(lang, "order_locked"))
            supplier = session.get(Distributor, purchase.distributor_id)
            total = total_of(purchase.lines)
            if body.paid != purchase.paid and total > 0:  # the vendor's account follows
                if body.paid:
                    add_entry(session, supplier, "payment", total, mode=purchase.pay_mode if purchase.pay_mode == "upi" else "cash",
                              purchase_id=purchase.id, note=f"Order {purchase.id}")
                else:
                    add_entry(session, supplier, "bill", total, purchase_id=purchase.id,
                              note=f"Order {purchase.id}: marked as not paid")
            purchase.paid = body.paid
            record(session, "supplier_paid" if body.paid else "supplier_unpaid", order=purchase.id, amount=total)
        if body.status is not None:
            if body.status not in NEXT[purchase.status]:
                raise HTTPException(409, tr(lang, "order_locked"))
            if body.status == "approved" and not all(line["rate"] for line in purchase.lines):
                raise HTTPException(409, tr(lang, "rates_missing"))
            if body.status == "received":
                for line in purchase.lines:
                    item = session.get(Item, line["item_id"])
                    qty = units_for(item, line["qty"], line["unit"], lang)
                    session.exec(update(Item).where(Item.id == item.id).values(qty=func.round(Item.qty + qty, 3))
                                 .execution_options(synchronize_session=False))
                if total_of(purchase.lines) > 0:  # the goods are now owed for, until paid
                    add_entry(session, session.get(Distributor, purchase.distributor_id), "bill", total_of(purchase.lines),
                              lines=purchase.lines, purchase_id=purchase.id, note=f"Order {purchase.id}")
            purchase.status = body.status
            record(session, f"restock_{body.status}", order=purchase.id,
                   supplier=session.get(Distributor, purchase.distributor_id).name, amount=total_of(purchase.lines))
        purchase.updated_at = datetime.now()
        session.add(purchase)
        session.commit()
    session.refresh(purchase)
    return purchase_out(session, purchase, lang)


# ---------------------------------------------------------------- the shop's account with each vendor
class BillLineIn(BaseModel):
    item_id: Optional[int] = None  # a product in the list; its stock goes up when add_stock is set
    name: str = Field(default="", max_length=60)  # anything else bought (bags, a crate)
    qty: float = Field(gt=0, le=100_000, allow_inf_nan=False)
    unit: Optional[str] = None
    rate: Optional[float] = Field(default=None, gt=0, le=1_000_000, allow_inf_nan=False)


class VendorBillIn(BaseModel):
    lines: list[BillLineIn] = Field(default_factory=list, max_length=50)
    amount: Optional[float] = Field(default=None, gt=0, le=10_000_000, allow_inf_nan=False)  # else the lines' total
    add_stock: bool = True
    note: str = Field(default="", max_length=200)
    paid: Optional[Literal["cash", "upi", "bank"]] = None  # paid on the spot: the payment is saved with the bill


class VendorPaymentIn(BaseModel):
    amount: float = Field(gt=0, le=10_000_000, allow_inf_nan=False)
    mode: Literal["cash", "upi", "bank"] = "cash"
    note: str = Field(default="", max_length=200)


def _supplier(session: Session, supplier_id: int, lang: str) -> Distributor:
    supplier = session.get(Distributor, supplier_id)
    if not supplier:
        raise HTTPException(404, tr(lang, "target_not_found"))
    return supplier


@router.get("/suppliers/{supplier_id}/account")
def supplier_account(supplier_id: int, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    """Every bill and payment with this vendor, what the shop owes, and the products bought from them."""
    supplier = _supplier(session, supplier_id, lang)
    entries = session.exec(select(SupplierEntry).where(SupplierEntry.distributor_id == supplier_id)
                           .order_by(SupplierEntry.created_at.desc(), SupplierEntry.id.desc())).all()
    products: dict[str, dict] = {}
    for entry in reversed(entries):  # oldest first, so the last rate wins
        if entry.type != "bill" or "marked as not paid" in entry.note:
            continue
        for line in entry.lines:
            row = products.setdefault(line["name"], {"name": line["name"], "qty": 0.0, "unit": line.get("unit") or "",
                                                     "rupees": 0.0, "last_rate": None, "last_date": None})
            row["qty"] = round(row["qty"] + line["qty"], 3)
            row["rupees"] = round(row["rupees"] + line["qty"] * (line.get("rate") or 0), 2)
            row["last_rate"] = line.get("rate") or row["last_rate"]
            row["last_date"] = entry.created_at.date().isoformat()
    return {**supplier_out(session, supplier),
            "bought": round(sum(e.amount for e in entries if e.type == "bill"), 2),
            "paid": round(sum(e.amount for e in entries if e.type == "payment"), 2),
            "entries": [e.model_dump(mode="json") for e in entries],
            "products": sorted(products.values(), key=lambda r: -r["rupees"])}


@router.post("/suppliers/{supplier_id}/bills", status_code=201)
def add_vendor_bill(supplier_id: int, body: VendorBillIn, session: Session = Depends(get_session),
                    lang: str = Depends(get_lang)):
    """Goods bought from the vendor: on credit (the shop owes it), or paid on the spot (`paid`, saved as a payment
    too). Products in the list go up in stock."""
    supplier = _supplier(session, supplier_id, lang)
    lines = []
    with _receiving:
        for line in body.lines:
            item = session.get(Item, line.item_id) if line.item_id else None
            if line.item_id and (not item or not item.active):
                raise HTTPException(404, tr(lang, "item_not_found"))
            name = item.name if item else " ".join(line.name.split())
            if not name:
                raise HTTPException(400, tr(lang, "bad_name"))
            unit = line.unit or (item.unit if item else "piece")
            if item and body.add_stock:
                qty = units_for(item, line.qty, unit, lang)
                session.exec(update(Item).where(Item.id == item.id).values(qty=func.round(Item.qty + qty, 3))
                             .execution_options(synchronize_session=False))
            lines.append({"item_id": item.id if item else None, "name": name, "qty": line.qty, "unit": unit,
                          "rate": line.rate})
        amount = body.amount or total_of(lines)
        if amount <= 0:
            raise HTTPException(400, tr(lang, "rates_missing"))
        add_entry(session, supplier, "bill", amount, lines=lines, note=body.note.strip())
        if body.paid:
            add_entry(session, supplier, "payment", amount, mode=body.paid, note=tr(lang, "paid_with_bill"))
        session.commit()
    return supplier_account(supplier_id, session, lang)


@router.post("/suppliers/{supplier_id}/payments", status_code=201)
def pay_vendor(supplier_id: int, body: VendorPaymentIn, session: Session = Depends(get_session),
               lang: str = Depends(get_lang)):
    """Money the shop paid the vendor. Never more than is owed: that would be a mistake, not an advance."""
    supplier = _supplier(session, supplier_id, lang)
    owed = owed_to(session, supplier_id)
    if body.amount > owed + 0.001:
        from .shop import rupees

        raise HTTPException(400, tr(lang, "pay_too_big", name=supplier.name, amount=rupees(max(owed, 0))))
    add_entry(session, supplier, "payment", body.amount, mode=body.mode, note=body.note.strip())
    session.commit()
    return supplier_account(supplier_id, session, lang)
