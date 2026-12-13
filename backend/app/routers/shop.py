"""The shop's own details, and messages (SMS) to customers.

A message is always written here from a fixed template: what the AI or a person asks for only picks the customer
and the kind of message, never the words, so nobody can make the shop send something else.

Messages go out as SMS by themselves when an SMS service (or the phone simulator) is set up; see app/sms.py.
Without one an sms: link is returned, which opens the messages app with the text ready, and the owner taps Send.
WhatsApp is only used for orders to suppliers.
"""

import logging
from typing import Literal, Optional
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from .. import sms
from ..auth import current_user, master_user, record
from ..db import get_session
from ..i18n import get_lang, tr
from ..models import Customer, ShopSetting, User
from ..spoken_numbers import indian
from .customers import balance_of, clean_phone

router = APIRouter(tags=["shop"])
log = logging.getLogger("kanakku.messages")

FIELDS = ("shop_name", "owner_name", "owner_phone", "bot_name", "auto_bill")
DEFAULT_BOT = "Kanakku Pillai"
GRAPH = "https://graph.facebook.com/v21.0"  # WhatsApp Cloud API, used for one-time codes sent on WhatsApp


def shop_details(session: Session) -> dict:
    found = {f: (session.get(ShopSetting, f) or ShopSetting(key=f)).value for f in FIELDS}
    found["auto_bill"] = found["auto_bill"] != "0"  # on unless the owner switched it off
    return {**found, "sms_auto": sms.ready(), "sms_by": sms.provider()}


def assistant_name(session: Session) -> str:
    """What the owner calls the assistant; its first word also wakes it, besides "Kanakku"."""
    found = session.get(ShopSetting, "bot_name")
    return (found.value if found else "").strip() or DEFAULT_BOT


class ShopIn(BaseModel):
    shop_name: str = Field(default="", max_length=60)
    owner_name: str = Field(default="", max_length=60)
    owner_phone: str = Field(default="", max_length=25)
    bot_name: str = Field(default="", max_length=30)
    auto_bill: bool = True  # send customers their bill (and receipts) by SMS


@router.get("/shop")
def get_shop(session: Session = Depends(get_session), _: User = Depends(current_user)):
    return shop_details(session)


@router.put("/shop")
def save_shop(body: ShopIn, session: Session = Depends(get_session), _: User = Depends(master_user),
              lang: str = Depends(get_lang)):
    phone = clean_phone(body.owner_phone)
    if phone is None:
        raise HTTPException(400, tr(lang, "bad_phone"))
    for key, value in (("shop_name", " ".join(body.shop_name.split())), ("owner_name", " ".join(body.owner_name.split())),
                       ("owner_phone", phone), ("bot_name", " ".join(body.bot_name.split())),
                       ("auto_bill", "1" if body.auto_bill else "0")):
        session.merge(ShopSetting(key=key, value=value))
    record(session, "shop_details_changed")
    session.commit()
    return shop_details(session)


def rupees(value: float) -> str:
    value = round(abs(value), 2)
    return f"₹{indian(int(value))}" if value == int(value) else f"₹{indian(int(value))}{f'{value % 1:.2f}'[1:]}"


def bill_lines(session: Session, lines: list, lang: str) -> tuple[list[str], float]:
    """Each product's line and the total, from the product list's own names and prices (never from what was said)."""
    from ..i18n import unit_name
    from ..models import Item

    shown, total = [], 0.0
    for line in lines:
        item = session.get(Item, line.item_id)
        if not item:
            raise HTTPException(404, tr(lang, "item_not_found"))
        amount = round(line.qty * item.price, 2) if line.amount is None else line.amount
        total += amount
        shown.append(product_line(item.name, line.qty, unit_name(line.unit or item.unit, lang),
                                  amount / line.qty if line.qty else item.price, amount))
    return shown, round(total, 2)


def product_line(name: str, qty: float, unit: str, rate: float, amount: float, indent: str = "") -> str:
    """• Aavin Milk 2 packet × ₹22 = ₹44"""
    return f"{indent}• {name} {qty:g} {unit} × {rupees(rate)} = {rupees(amount)}"


def statement_lines(session: Session, customer_id: int, lang: str, count: int = 10) -> str:
    """The customer's latest account entries, oldest first, with every product bought and its rate."""
    from ..i18n import unit_name
    from ..models import Transaction

    entries = session.exec(select(Transaction).where(Transaction.customer_id == customer_id)
                           .order_by(Transaction.id.desc()).limit(count)).all()
    lines = []
    for e in reversed(entries):
        if e.type == "udhaar":
            what = tr(lang, "st_credit")
        elif e.mode == "discount":
            what = tr(lang, "st_discount")
        else:
            what = tr(lang, "bill_upi" if e.mode == "upi" else "bill_cash")
        products = e.lines or []
        note = f" — {e.note}" if e.note and not products and not e.note.lower().startswith("udhaar") else ""
        lines.append(f"- {e.created_at:%d-%m}: {rupees(e.amount)} {what}{note}")
        for p in products:
            lines.append(product_line(p.get("name", "?"), p.get("qty") or 0, unit_name(p.get("unit") or "", lang),
                                      p.get("rate") or 0, p.get("amount") or 0, indent="   "))
    return "\n".join(lines) or tr(lang, "st_none")


def customer_message(session: Session, customer: Customer, kind: str, lang: str, amount: float = 0,
                     lines: Optional[list] = None, mode: str = "credit") -> str:
    shop = shop_details(session)
    name = shop["shop_name"]
    places = {"shop": f" at {name}" if name else "", "shop_hi": f"{name} से: " if name else "",
              "shop_ta": f"{name}: " if name else ""}
    balance = balance_of(session, customer.id)
    if kind == "bill":
        from datetime import date

        shown, total = bill_lines(session, lines or [], lang)
        text = tr(lang, "msg_bill", name=customer.name, date=f"{date.today():%d-%m-%Y}", lines="\n".join(shown),
                  total=rupees(total), how=tr(lang, f"bill_{mode}"), balance=rupees(max(balance, 0)), **places)
    elif kind == "statement":
        text = tr(lang, "msg_statement", name=customer.name, lines=statement_lines(session, customer.id, lang),
                  balance=rupees(max(balance, 0)), **places)
    elif kind == "discount":
        text = tr(lang, "msg_discount", name=customer.name, amount=rupees(amount), balance=rupees(max(balance, 0)), **places)
    elif balance > 0:
        text = tr(lang, "msg_due", name=customer.name, amount=rupees(balance), **places)
    elif balance < 0:
        text = tr(lang, "msg_advance", name=customer.name, amount=rupees(balance), **places)
    else:
        text = tr(lang, "msg_settled", name=customer.name, **places)
    if shop["owner_phone"]:
        owner = f"{shop['owner_name']}, " if shop["owner_name"] else ""
        text += tr(lang, "msg_contact", owner=owner, phone=f"+{shop['owner_phone']}")
    return text


class BillLineIn(BaseModel):
    item_id: int
    qty: float = Field(gt=0, le=100_000, allow_inf_nan=False)
    unit: Optional[str] = Field(default=None, max_length=12)
    amount: Optional[float] = Field(default=None, ge=0, le=1_000_000, allow_inf_nan=False)  # as charged, if not qty x price


class MessageIn(BaseModel):
    kind: Literal["balance", "discount", "bill", "statement"] = "balance"
    amount: float = Field(default=0, ge=0, le=1_000_000, allow_inf_nan=False)
    lines: list[BillLineIn] = Field(default_factory=list, max_length=50)  # for a bill
    mode: Literal["credit", "cash", "upi"] = "credit"


@router.post("/customers/{customer_id}/message")
def message_customer(customer_id: int, body: MessageIn, session: Session = Depends(get_session),
                     user: User = Depends(current_user), lang: str = Depends(get_lang)):
    customer = session.get(Customer, customer_id)
    if not customer:
        raise HTTPException(404, tr(lang, "customer_not_found"))
    if body.kind == "discount" and user.role == "employee":
        raise HTTPException(403, tr(lang, "discount_owner_only"))
    if not customer.phone:
        raise HTTPException(400, tr(lang, "no_phone", name=customer.name))
    if body.kind == "bill" and not body.lines:
        raise HTTPException(400, tr(lang, "nothing_changed"))
    text = customer_message(session, customer, body.kind, lang, body.amount, body.lines, body.mode)
    problem = sms.send(customer.phone, text, shop_details(session)["shop_name"])
    record(session, "message_sent" if problem is None else "message_prepared", customer=customer.name, kind=body.kind)
    session.commit()
    return {"sent": problem is None, "problem": None if problem in (None, "not_set_up") else problem, "text": text,
            "channel": "sms", "link": sms.link(customer.phone, text)}


def receipt(session: Session, background, customer: Customer, kind: str, amount: float, mode: Optional[str],
            note: str, lang: str) -> None:
    """After money comes in or credit is given: an SMS with the new balance, if the owner left bills on and SMS is
    set up. Sent after the reply, so a slow SMS service never holds up the counter."""
    shop = shop_details(session)
    if not customer.phone or not shop["auto_bill"] or not sms.ready():
        return
    balance = rupees(max(balance_of(session, customer.id), 0))
    name = shop["shop_name"] or "Kanakku Pillai"
    if kind == "payment":
        text = tr(lang, "sms_paid", shop=name, amount=rupees(amount), name=customer.name,
                  how=tr(lang, "bill_upi" if mode == "upi" else "bill_cash"), balance=balance)
    else:
        text = tr(lang, "sms_credit", shop=name, amount=rupees(amount), note=f" ({note})" if note else "", balance=balance)
    background.add_task(sms.send, customer.phone, text, name)
    record(session, "message_sent", customer=customer.name, kind="receipt")
    session.commit()


def tell_customer(session: Session, customer: Optional[Customer], text: str) -> bool:
    """A message the app sends by itself (receipts, online orders). Only when SMS is set up; never fails the caller."""
    if not customer or not customer.phone or not sms.ready():
        return False
    try:
        problem = sms.send(customer.phone, text, shop_details(session)["shop_name"])
    except Exception:  # noqa: BLE001 - a message must never undo the entry it is about
        problem = "error"
    return problem is None


@router.get("/names")
def names_in_script(lang: str = "en", session: Session = Depends(get_session), _: User = Depends(current_user),
                    x_gemini_key: Optional[str] = Header(default=None)):
    """How each customer's and product's name is written in this language's script. Missing ones are written in
    the background; `pending` says to ask again in a moment."""
    from .. import names
    from ..agent.llm import key_or_server

    waiting = any(names.missing(session).values()) and bool(key_or_server(x_gemini_key) or names.transliterate is not names._gemini)
    if waiting:
        names.fill_soon(x_gemini_key)
    return {"forms": names.forms(session, lang), "pending": waiting}
