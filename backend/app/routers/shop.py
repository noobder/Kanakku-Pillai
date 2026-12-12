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
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session

from ..auth import current_user, master_user, record
from ..db import get_session
from ..i18n import get_lang, tr
from ..models import Customer, ShopSetting, User
from ..spoken_numbers import indian
from .customers import balance_of, clean_phone

router = APIRouter(tags=["shop"])
log = logging.getLogger("kanakku.whatsapp")

FIELDS = ("shop_name", "owner_name", "owner_phone")
GRAPH = "https://graph.facebook.com/v21.0"


def shop_details(session: Session) -> dict:
    found = {f: (session.get(ShopSetting, f) or ShopSetting(key=f)).value for f in FIELDS}
    return {**found, "whatsapp_auto": whatsapp_ready()}


def whatsapp_ready() -> bool:
    return bool(os.getenv("WHATSAPP_TOKEN", "").strip() and os.getenv("WHATSAPP_PHONE_ID", "").strip())


class ShopIn(BaseModel):
    shop_name: str = Field(default="", max_length=60)
    owner_name: str = Field(default="", max_length=60)
    owner_phone: str = Field(default="", max_length=25)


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
                       ("owner_phone", phone)):
        session.merge(ShopSetting(key=key, value=value))
    record(session, "shop_details_changed")
    session.commit()
    return shop_details(session)


def rupees(value: float) -> str:
    value = round(abs(value), 2)
    return f"₹{indian(int(value))}" if value == int(value) else f"₹{indian(int(value))}{f'{value % 1:.2f}'[1:]}"


def customer_message(session: Session, customer: Customer, kind: str, lang: str, amount: float = 0) -> str:
    shop = shop_details(session)
    name = shop["shop_name"]
    places = {"shop": f" at {name}" if name else "", "shop_hi": f"{name} से: " if name else "",
              "shop_ta": f"{name}: " if name else ""}
    balance = balance_of(session, customer.id)
    if kind == "discount":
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


def send_whatsapp(phone: str, text: str, customer: str, amount: str) -> Optional[str]:
    """Sends through the Cloud API. None if it was sent, otherwise why not (never the token)."""
    token, phone_id = os.getenv("WHATSAPP_TOKEN", "").strip(), os.getenv("WHATSAPP_PHONE_ID", "").strip()
    template = os.getenv("WHATSAPP_TEMPLATE", "").strip()
    if template:
        message = {"type": "template", "template": {
            "name": template, "language": {"code": os.getenv("WHATSAPP_TEMPLATE_LANG", "en").strip() or "en"},
            "components": [{"type": "body", "parameters": [{"type": "text", "text": customer},
                                                          {"type": "text", "text": amount}]}]}}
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


class MessageIn(BaseModel):
    kind: Literal["balance", "discount"] = "balance"
    amount: float = Field(default=0, ge=0, le=1_000_000, allow_inf_nan=False)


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
    text = customer_message(session, customer, body.kind, lang, body.amount)
    problem = "not_set_up"
    if whatsapp_ready():
        shown = rupees(body.amount if body.kind == "discount" else balance_of(session, customer.id))
        problem = send_whatsapp(customer.phone, text, customer.name, shown)
    record(session, "message_sent" if problem is None else "message_prepared", customer=customer.name, kind=body.kind)
    session.commit()
    return {"sent": problem is None, "problem": None if problem in (None, "not_set_up") else problem, "text": text,
            "whatsapp_url": f"https://wa.me/{customer.phone}?text={quote(text)}"}
