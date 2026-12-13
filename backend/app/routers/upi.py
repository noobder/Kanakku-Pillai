"""Fake incoming UPI payment, for the demo."""

import random
import threading

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlmodel import Session, select

from ..db import get_session
from ..i18n import get_lang, tr
from ..models import Customer
from ..parser.matching import match_customer
from .customers import add_transaction, balance_of, customer_out
from .parse import load_context

router = APIRouter(prefix="/upi", tags=["upi"])

APPS = ["PhonePe", "Google Pay", "Paytm"]


def payer_name_for(name: str) -> str:
    """UPI apps show the bank name, which rarely includes "ji"."""
    return " ".join(w for w in name.split() if w.lower() != "ji") or name


# Reading a balance and paying it must not interleave, or two payments overpay a khata.
_one_at_a_time = threading.Lock()


@router.post("/simulate")
def simulate(background: BackgroundTasks, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    with _one_at_a_time:
        return _pay(session, lang, background)


def _pay(session: Session, lang: str, background: BackgroundTasks = None):
    owing = [(c, balance_of(session, c.id)) for c in session.exec(select(Customer)).all()]
    owing = [(c, b) for c, b in owing if b >= 1]
    if not owing:
        raise HTTPException(409, tr(lang, "nobody_owes"))

    chosen, balance = random.choice(owing)
    top = int(min(balance, 500) // 50)
    amount = random.randint(1, top) * 50 if top else balance
    payer = payer_name_for(chosen.name)
    app_name = random.choice(APPS)

    # Match the payer's name back to a khata, as with a real UPI notification.
    match = match_customer(payer, load_context(session))
    if not match:
        raise HTTPException(409, tr(lang, "payer_unmatched", name=payer))
    customer = session.get(Customer, match.id)
    add_transaction(session, customer, "payment", amount, "upi", app_name)
    if background is not None:
        from .shop import receipt

        receipt(session, background, customer, "payment", amount, "upi", app_name, lang)

    result = customer_out(session, customer)
    return {
        "amount": amount,
        "payer_name": payer,
        "app": app_name,
        "message": f"₹{amount:g} received from {payer} via {app_name}",
        "customer": result,
        "new_balance": result["balance"],
    }
