"""Reminding customers of what they owe, by SMS, when it crosses the shop's own limits.

A customer is due a reminder when they owe something and either
  * they owe at least `amount` rupees, or
  * they have not paid anything for `days` days (since their last payment, or their first credit),
and they were not reminded in the last `gap` days, so nobody is sent the same message every day.

The owner sets the three numbers in Credit > Reminders. With an SMS service (or the phone simulator) set up, "Send
reminders" sends them, and with "send by itself" switched on they go out every day without anyone tapping;
otherwise each message opens in the messages app, ready to send (see app/sms.py).
"""

import asyncio
import logging
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from .. import sms
from ..auth import admin_user, master_user, record
from ..db import engine, get_session
from ..i18n import get_lang
from ..models import Activity, Customer, ShopSetting, Transaction, User
from .customers import balance_of

router = APIRouter(tags=["reminders"])
log = logging.getLogger("kanakku.reminders")

DEFAULTS = {"remind_amount": 2000.0, "remind_days": 30.0, "remind_gap": 7.0}
CHECK_EVERY = 6 * 3600  # seconds between automatic rounds


def limits(session: Session) -> dict:
    found = {}
    for key, default in DEFAULTS.items():
        setting = session.get(ShopSetting, key)
        try:
            found[key] = float(setting.value) if setting and setting.value else default
        except ValueError:
            found[key] = default
    auto = session.get(ShopSetting, "remind_auto")
    found["remind_auto"] = bool(auto and auto.value == "1")
    return found


def _last_reminded(session: Session) -> dict[str, datetime]:
    last: dict[str, datetime] = {}
    # the activity log survives a demo reset, but the customers it named do not
    resets = [a.created_at for a in session.exec(select(Activity).where(Activity.action == "demo_reset")).all()]
    fresh_from = max(resets) if resets else datetime.min
    for entry in session.exec(select(Activity).where(Activity.action == "reminder_sent")).all():
        name = str((entry.detail or {}).get("customer") or "")
        if name and entry.created_at > fresh_from and (name not in last or entry.created_at > last[name]):
            last[name] = entry.created_at
    return last


def owing(session: Session) -> list[dict]:
    """Everyone who owes something: how much, days since they last paid, and when they were last reminded."""
    now, last = datetime.now(), _last_reminded(session)
    people = []
    for customer in session.exec(select(Customer)).all():
        balance = balance_of(session, customer.id)
        if balance <= 0:
            continue
        entries = session.exec(select(Transaction).where(Transaction.customer_id == customer.id)).all()
        paid = [t.created_at for t in entries if t.type == "payment" and t.mode != "discount"]
        since = max(paid) if paid else min(t.created_at for t in entries)
        reminded = last.get(customer.name)
        people.append({"customer_id": customer.id, "name": customer.name, "balance": balance,
                       "days": (now - since).days, "has_phone": bool(customer.phone),
                       "last_reminded": reminded.isoformat(timespec="minutes") if reminded else None,
                       "reminded_days_ago": (now - reminded).days if reminded else None})
    return sorted(people, key=lambda p: -p["balance"])


def due(session: Session, rules: Optional[dict] = None) -> list[dict]:
    rules = rules or limits(session)
    result = []
    for person in owing(session):
        over = person["balance"] >= rules["remind_amount"] or person["days"] >= rules["remind_days"]
        rested = person["reminded_days_ago"] is None or person["reminded_days_ago"] >= rules["remind_gap"]
        if over and rested:
            result.append({**person, "why": "amount" if person["balance"] >= rules["remind_amount"] else "days"})
    return result


@router.get("/reminders")
def reminders(session: Session = Depends(get_session), _: User = Depends(admin_user)):
    rules = limits(session)
    return {**rules, "sms_auto": sms.ready(), "due": due(session, rules)}


class LimitsIn(BaseModel):
    remind_amount: float = Field(ge=0, le=10_000_000, allow_inf_nan=False)
    remind_days: float = Field(ge=1, le=365, allow_inf_nan=False)
    remind_gap: float = Field(ge=1, le=90, allow_inf_nan=False)
    remind_auto: bool = False


@router.put("/reminders/settings")
def save_limits(body: LimitsIn, session: Session = Depends(get_session), _: User = Depends(master_user)):
    for key in DEFAULTS:
        session.merge(ShopSetting(key=key, value=f"{getattr(body, key):g}"))
    session.merge(ShopSetting(key="remind_auto", value="1" if body.remind_auto else "0"))
    record(session, "reminder_limits_changed", amount=body.remind_amount, days=body.remind_days, gap=body.remind_gap)
    session.commit()
    return reminders(session)


class SendIn(BaseModel):
    customer_ids: list[int] = Field(default_factory=list, max_length=500)  # empty: everyone due now


def send_due(session: Session, lang: str, only: Optional[list[int]] = None) -> list[dict]:
    """Sends (or prepares) the reminder for each customer due, and notes it so they are not reminded again soon."""
    from .shop import customer_message, shop_details

    results = []
    for person in due(session):
        if only and person["customer_id"] not in only:
            continue
        customer = session.get(Customer, person["customer_id"])
        if not customer.phone:
            results.append({"name": customer.name, "sent": False, "problem": "no_phone"})
            continue
        text = customer_message(session, customer, "balance", lang)
        problem = sms.send(customer.phone, text, shop_details(session)["shop_name"])
        record(session, "reminder_sent", customer=customer.name, amount=person["balance"],
               how="sms" if problem is None else "link")
        results.append({"name": customer.name, "sent": problem is None,
                        "problem": None if problem in (None, "not_set_up") else problem,
                        "link": sms.link(customer.phone, text)})
    session.commit()
    return results


@router.post("/reminders/send")
def send(body: SendIn, session: Session = Depends(get_session), lang: str = Depends(get_lang),
         _: User = Depends(admin_user)):
    return {"results": send_due(session, lang, body.customer_ids or None)}


async def remind_daily() -> None:
    """With SMS set up and the owner's say-so, due reminders go out by themselves."""
    while True:
        try:
            with Session(engine) as session:
                if limits(session)["remind_auto"] and sms.ready():
                    sent = await asyncio.to_thread(send_due, session, "en")
                    if sent:
                        log.info("sent %d payment reminders", sum(r["sent"] for r in sent))
        except Exception as error:  # never stop the app over a reminder
            log.warning("reminders failed: %s", type(error).__name__)
        await asyncio.sleep(CHECK_EVERY)

