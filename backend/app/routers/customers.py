import re
from typing import Literal, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlmodel import Session, select

from .. import otp
from ..auth import admin_user, current_user, record
from ..db import get_session
from ..i18n import get_lang, tr
from ..models import Customer, CustomerEdit, Sale, Transaction, User
from ..parser.numbers import MULTIPLIERS, UNITS, is_number
from ..parser.rule_parser import KEYWORDS
from ..parser.text import normalize

router = APIRouter(tags=["customers"])


class TransactionIn(BaseModel):
    customer_id: Optional[int] = None
    customer_name: Optional[str] = Field(default=None, max_length=60)  # opens a new khata for udhaar
    customer_phone: str = Field(default="", max_length=25)
    phone_token: str = Field(default="", max_length=64)  # from /otp/verify, when a number is saved for the first time
    type: Literal["udhaar", "payment"]
    amount: float = Field(ge=1, le=1_000_000, allow_inf_nan=False)
    mode: Literal["cash", "upi", "discount"] = "cash"  # a discount lowers what is owed; no money comes in
    note: str = ""

    @model_validator(mode="after")
    def needs_customer(self):
        if self.customer_id is None and not (self.customer_name or "").strip():
            raise ValueError("customer_id or customer_name is required")
        if self.mode == "discount" and self.type != "payment":
            raise ValueError("a discount is given against what is owed")
        return self


def balance_of(session: Session, customer_id: int) -> float:
    txns = session.exec(select(Transaction).where(Transaction.customer_id == customer_id)).all()
    return round(sum(t.amount if t.type == "udhaar" else -t.amount for t in txns), 2)


def customer_out(session: Session, customer: Customer) -> dict:
    # Read attributes directly: after a commit, model_dump() would miss expired fields.
    return {"id": customer.id, "name": customer.name, "phone": customer.phone,
            "balance": balance_of(session, customer.id)}


@router.get("/customers")
def list_customers(session: Session = Depends(get_session)):
    customers = [customer_out(session, c) for c in session.exec(select(Customer)).all()]
    return sorted(customers, key=lambda c: -c["balance"])


class CustomerIn(BaseModel):
    name: str = Field(max_length=60)
    phone: str = Field(default="", max_length=25)
    phone_token: str = Field(default="", max_length=64)  # from /otp/verify for this number


def clean_phone(raw: str) -> Optional[str]:
    """Digits with country code, as WhatsApp links need them; None if it is not a phone number."""
    if not raw.strip():
        return ""
    if not re.fullmatch(r"\+?[\d\s()-]+", raw.strip()):
        return None
    digits = re.sub(r"\D", "", raw)
    if len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 10:
        digits = "91" + digits
    return digits if 11 <= len(digits) <= 15 else None


def check_phone_free(session: Session, phone: str, lang: str, own: Optional[int] = None) -> None:
    other = session.exec(select(Customer).where(Customer.phone == phone)).first()
    if other and other.id != own:
        raise HTTPException(409, tr(lang, "phone_taken", name=other.name))


def khata_phone(session: Session, customer: Customer, raw: str, lang: str, token: str = "") -> None:
    """Credit is only given to someone with a mobile number; save it if this is the first time."""
    if customer.phone:
        return
    phone = clean_phone(raw)
    if phone is None:
        raise HTTPException(400, tr(lang, "bad_phone"))
    if not phone:
        raise HTTPException(400, tr(lang, "phone_needed"))
    check_phone_free(session, phone, lang, customer.id)
    otp.require(session, phone, token, lang)
    customer.phone = phone
    session.add(customer)


def checked_name(raw: str, lang: str) -> str:
    name = " ".join(raw.split())
    key = normalize(name)
    # A name made only of command words or numbers could never be recognised in speech.
    reserved = KEYWORDS | set(UNITS) | set(MULTIPLIERS)
    if not key or all(word in reserved or is_number(word) for word in key.split()):
        raise HTTPException(400, tr(lang, "bad_name"))
    return name


def checked_phone(raw: str, lang: str) -> str:
    phone = clean_phone(raw)
    if phone is None:
        raise HTTPException(400, tr(lang, "bad_phone"))
    if not phone:
        raise HTTPException(400, tr(lang, "phone_needed"))
    return phone


@router.post("/customers", status_code=201)
def create_customer(body: CustomerIn, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    name = checked_name(body.name, lang)
    phone = checked_phone(body.phone, lang)
    check_phone_free(session, phone, lang)  # two people may share a name, never a number
    otp.require(session, phone, body.phone_token, lang)
    customer = Customer(name=name, phone=phone)
    session.add(customer)
    record(session, "customer_added", customer=name)
    session.commit()
    return customer_out(session, customer)


@router.get("/customers/{customer_id}/transactions")
def customer_transactions(customer_id: int, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    if not session.get(Customer, customer_id):
        raise HTTPException(404, tr(lang, "customer_not_found"))
    query = (select(Transaction).where(Transaction.customer_id == customer_id)
             .order_by(Transaction.created_at.desc(), Transaction.id.desc()))
    return session.exec(query).all()


def add_transaction(session: Session, customer: Customer, kind: str, amount: float,
                    mode: str, note: str = "") -> Transaction:
    txn = Transaction(customer_id=customer.id, type=kind, amount=amount, note=note,
                      mode=mode if kind == "payment" else None)
    session.add(txn)
    action = "credit" if kind == "udhaar" else "discount" if mode == "discount" else "payment"
    record(session, action, customer=customer.name, amount=amount)
    if kind == "udhaar":
        # Goods given on credit count as a sale in the daily cash/UPI/credit split.
        session.add(Sale(amount=amount, mode="credit", note=f"Udhaar: {customer.name}"))
    session.commit()
    session.refresh(txn)
    return txn


@router.post("/transactions", status_code=201)
def create_transaction(body: TransactionIn, background: BackgroundTasks, session: Session = Depends(get_session),
                       lang: str = Depends(get_lang), user: User = Depends(current_user)):
    if body.mode == "discount" and user.role == "employee":
        raise HTTPException(403, tr(lang, "discount_owner_only"))
    if body.customer_id is not None:
        customer = session.get(Customer, body.customer_id)
        if not customer:
            raise HTTPException(404, tr(lang, "customer_not_found"))
    else:
        name = " ".join(body.customer_name.split())
        same = [c for c in session.exec(select(Customer)).all() if normalize(c.name) == normalize(name)]
        if len(same) > 1:
            raise HTTPException(409, tr(lang, "which_one", name=name))
        customer = same[0] if same else None
        if not customer:
            if body.type == "payment":
                raise HTTPException(404, tr(lang, "no_khata"))
            customer = Customer(name=name)
            session.add(customer)
            session.flush()
    if body.type == "udhaar":
        khata_phone(session, customer, body.customer_phone, lang, body.phone_token)
    if body.mode == "discount" and body.amount > balance_of(session, customer.id) + 0.001:
        raise HTTPException(400, tr(lang, "discount_too_big", name=customer.name, amount=f"₹{max(balance_of(session, customer.id), 0):g}"))
    txn = add_transaction(session, customer, body.type, body.amount, body.mode, body.note)
    if body.mode != "discount":  # a discount has its own message, sent when the owner asks for it
        from .shop import receipt

        receipt(session, background, customer, body.type, body.amount, body.mode, body.note, lang)
    return {"transaction": txn.model_dump(mode="json"), "customer": customer_out(session, customer)}


class CustomerChange(BaseModel):
    name: str = Field(max_length=60)
    phone: str = Field(max_length=25)
    phone_token: str = Field(default="", max_length=64)  # from /otp/verify for the number that will be on file


@router.patch("/customers/{customer_id}")
def edit_customer(customer_id: int, body: CustomerChange, session: Session = Depends(get_session),
                  lang: str = Depends(get_lang), user: User = Depends(admin_user)):
    """A new name or number, checked with a code sent to the number that will be on file.

    The old details are kept in customer_edits, which can only grow, and the record can only change to match it."""
    customer = session.get(Customer, customer_id)
    if not customer:
        raise HTTPException(404, tr(lang, "customer_not_found"))
    name, phone = checked_name(body.name, lang), checked_phone(body.phone, lang)
    if name == customer.name and phone == customer.phone:
        raise HTTPException(400, tr(lang, "nothing_changed"))
    check_phone_free(session, phone, lang, customer.id)
    otp.require(session, phone, body.phone_token, lang)
    session.add(CustomerEdit(customer_id=customer.id, old_name=customer.name, old_phone=customer.phone, name=name,
                             phone=phone, user_name=user.name))
    session.flush()  # the edit must be on file before the record may change to match it
    record(session, "customer_edited", customer=name, before=customer.name)
    customer.name, customer.phone = name, phone
    session.add(customer)
    session.commit()
    return customer_out(session, customer)


@router.get("/customers/{customer_id}/edits")
def customer_edits(customer_id: int, session: Session = Depends(get_session)):
    """Earlier names and numbers, newest first. Only the last 4 digits of old numbers are shown."""
    edits = session.exec(select(CustomerEdit).where(CustomerEdit.customer_id == customer_id)
                         .order_by(CustomerEdit.id.desc())).all()
    hide = lambda phone: f"••{phone[-4:]}" if phone else ""  # noqa: E731
    return [{"when": e.created_at.isoformat(timespec="minutes"), "by": e.user_name, "old_name": e.old_name,
             "name": e.name, "old_phone": hide(e.old_phone), "phone": hide(e.phone)} for e in edits]
