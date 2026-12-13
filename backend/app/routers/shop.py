"""The shop's own details, and messages to customers on WhatsApp.

A message is always written here from a fixed template: what the AI or a person asks for only picks the customer
and the kind of message, never the words, so nobody can make the shop send something else.

Sending without a tap needs the WhatsApp Business Cloud API (Meta). Put WHATSAPP_TOKEN and WHATSAPP_PHONE_ID in
backend/.env; WHATSAPP_TEMPLATE (with WHATSAPP_TEMPLATE_LANG) uses an approved template, which WhatsApp requires
for a customer who has not written to the shop in the last 24 hours. Without them a wa.me link is returned and
the owner taps Send in WhatsApp.
"""

import logging
import os
from typing import Literal, Optional
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..auth import current_user, master_user, record
from ..db import get_session
from ..i18n import get_lang, tr
from ..models import Customer, ShopSetting, User
from ..spoken_numbers import indian
from .customers import balance_of, clean_phone

router = APIRouter(tags=["shop"])
log = logging.getLogger("kanakku.whatsapp")

FIELDS = ("shop_name", "owner_name", "owner_phone", "bot_name", "auto_bill")
DEFAULT_BOT = "Kanakku Pillai"
GRAPH = "https://graph.facebook.com/v21.0"


def shop_details(session: Session) -> dict:
    found = {f: (session.get(ShopSetting, f) or ShopSetting(key=f)).value for f in FIELDS}
    found["auto_bill"] = found["auto_bill"] != "0"  # on unless the owner switched it off
    return {**found, "whatsapp_auto": whatsapp_ready()}


def assistant_name(session: Session) -> str:
    """What the owner calls the assistant; its first word also wakes it, besides "Kanakku"."""
    found = session.get(ShopSetting, "bot_name")
    return (found.value if found else "").strip() or DEFAULT_BOT


def whatsapp_ready() -> bool:
    return bool(os.getenv("WHATSAPP_TOKEN", "").strip() and os.getenv("WHATSAPP_PHONE_ID", "").strip())


class ShopIn(BaseModel):
    shop_name: str = Field(default="", max_length=60)
    owner_name: str = Field(default="", max_length=60)
    owner_phone: str = Field(default="", max_length=25)
    bot_name: str = Field(default="", max_length=30)
    auto_bill: bool = True  # send customers their bill on WhatsApp after a sale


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
        shown.append(f"- {item.name} {line.qty:g} {unit_name(line.unit or item.unit, lang)}: {rupees(amount)}")
    return shown, round(total, 2)


def statement_lines(session: Session, customer_id: int, lang: str, count: int = 10) -> str:
    """The customer's latest account entries, oldest first, with what they bought (the entry's own note)."""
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
        note = f" — {e.note}" if e.note and not e.note.lower().startswith("udhaar") else ""
        lines.append(f"- {e.created_at:%d-%m}: {rupees(e.amount)} {what}{note}")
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


def send_whatsapp(phone: str, text: str, customer: str, amount: str, template_env: str = "WHATSAPP_TEMPLATE",
                  extra: Optional[list[str]] = None) -> Optional[str]:
    """Sends through the Cloud API. None if it was sent, otherwise why not (never the token).

    A plain text message only reaches a customer who wrote to the shop in the last 24 hours; an approved template
    (WHATSAPP_TEMPLATE for account messages, WHATSAPP_BILL_TEMPLATE for bills) reaches anyone."""
    token, phone_id = os.getenv("WHATSAPP_TOKEN", "").strip(), os.getenv("WHATSAPP_PHONE_ID", "").strip()
    template = os.getenv(template_env, "").strip()
    if template:
        values = [customer, amount, *(extra or [])]
        message = {"type": "template", "template": {
            "name": template, "language": {"code": os.getenv("WHATSAPP_TEMPLATE_LANG", "en").strip() or "en"},
            "components": [{"type": "body", "parameters": [{"type": "text", "text": v} for v in values]}]}}
    else:
        message = {"type": "text", "text": {"body": text, "preview_url": False}}
    try:
        with httpx.Client(timeout=10) as client:
            response = client.post(f"{GRAPH}/{phone_id}/messages", headers={"Authorization": f"Bearer {token}"},
                                   json={"messaging_product": "whatsapp", "to": phone, **message})
        if response.status_code >= 400:
            log.warning("whatsapp refused: HTTP %s", response.status_code)
            return f"WhatsApp refused the message (HTTP {response.status_code})"
        return None
    except httpx.HTTPError as error:
        log.warning("whatsapp not reachable: %s", type(error).__name__)
        return "WhatsApp could not be reached"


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
    problem = "not_set_up"
    if whatsapp_ready():
        if body.kind == "bill":
            shown_lines, total = bill_lines(session, body.lines, lang)
            problem = send_whatsapp(customer.phone, text, customer.name, rupees(total), "WHATSAPP_BILL_TEMPLATE",
                                    ["; ".join(line.lstrip("- ") for line in shown_lines),
                                     rupees(max(balance_of(session, customer.id), 0))])
        else:
            shown = rupees(body.amount if body.kind == "discount" else balance_of(session, customer.id))
            problem = send_whatsapp(customer.phone, text, customer.name, shown)
    record(session, "message_sent" if problem is None else "message_prepared", customer=customer.name, kind=body.kind)
    session.commit()
    return {"sent": problem is None, "problem": None if problem in (None, "not_set_up") else problem, "text": text,
            "whatsapp_url": f"https://wa.me/{customer.phone}?text={quote(text)}"}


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
