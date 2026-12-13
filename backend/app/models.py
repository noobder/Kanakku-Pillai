"""SQLModel tables.

A customer's udhaar balance is not stored: it is always computed from their
transactions (udhaar adds, payment subtracts).
"""

from datetime import datetime
from typing import Optional

from pydantic import NaiveDatetime
from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel


class Customer(SQLModel, table=True):
    __tablename__ = "customers"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    phone: str = ""


class Transaction(SQLModel, table=True):
    __tablename__ = "transactions"

    id: Optional[int] = Field(default=None, primary_key=True)
    customer_id: int = Field(foreign_key="customers.id", index=True)
    type: str  # "udhaar" | "payment"
    amount: float
    mode: Optional[str] = None  # payments: "cash" | "upi"
    note: str = ""
    # credit for products: what was bought, [{item_id, name, qty, unit, rate, amount}]
    lines: list = Field(default_factory=list, sa_column=Column(JSON, nullable=False, server_default="[]"))
    created_at: NaiveDatetime = Field(default_factory=datetime.now, index=True)


class Distributor(SQLModel, table=True):
    __tablename__ = "distributors"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    phone: str
    upi_id: str = Field(default="")  # to pay the salesperson


class Item(SQLModel, table=True):
    __tablename__ = "items"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    qty: float
    unit: str
    price: float
    avg_daily_sales: float
    case_size: int = 1  # how many units come in one case / peti
    aliases: str = ""  # comma separated
    distributor_id: int = Field(foreign_key="distributors.id")
    active: bool = Field(default=True)  # removed products are hidden, never deleted
    reorder_level: float = Field(default=0)  # warn when stock falls to this (0: use daily sales only)


class Sale(SQLModel, table=True):
    __tablename__ = "sales"

    id: Optional[int] = Field(default=None, primary_key=True)
    item_id: Optional[int] = Field(default=None, foreign_key="items.id")
    qty: float = 0
    amount: float
    mode: str  # "cash" | "upi" | "credit"
    note: str = ""
    created_at: NaiveDatetime = Field(default_factory=datetime.now, index=True)


class Order(SQLModel, table=True):
    __tablename__ = "orders"

    id: Optional[int] = Field(default=None, primary_key=True)
    distributor_id: int = Field(foreign_key="distributors.id")
    lines: list = Field(default_factory=list, sa_column=Column(JSON))
    status: str = "Sent"  # "Sent" | "Delivered"
    created_at: NaiveDatetime = Field(default_factory=datetime.now)


class User(SQLModel, table=True):
    __tablename__ = "users"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    username: str = Field(index=True, unique=True)
    password_hash: str
    role: str  # "master" | "admin" | "employee"
    status: str  # "active" | "pending" | "rejected" | "disabled"
    created_at: NaiveDatetime = Field(default_factory=datetime.now)


class AuthSession(SQLModel, table=True):
    __tablename__ = "auth_sessions"

    id: Optional[int] = Field(default=None, primary_key=True)
    token_hash: str = Field(index=True)
    user_id: int = Field(foreign_key="users.id")
    expires_at: NaiveDatetime


class Activity(SQLModel, table=True):
    """Who did what. Append-only, like the ledger."""

    __tablename__ = "activity"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: Optional[int] = None
    user_name: str
    action: str
    detail: dict = Field(default_factory=dict, sa_column=Column(JSON))
    created_at: NaiveDatetime = Field(default_factory=datetime.now, index=True)


class Purchase(SQLModel, table=True):
    """A restock order. It changes as it moves along, and every step is in the activity log."""

    __tablename__ = "purchases"

    id: Optional[int] = Field(default=None, primary_key=True)
    distributor_id: int = Field(foreign_key="distributors.id")
    status: str = Field(default="draft", index=True)  # draft, rates, approved, confirmed, received, cancelled
    lines: list = Field(default_factory=list, sa_column=Column(JSON))
    pay_mode: Optional[str] = None  # "upi" | "later"
    paid: bool = False
    source: str = "manual"  # "auto": drafted when stock ran low
    created_at: NaiveDatetime = Field(default_factory=datetime.now)
    updated_at: NaiveDatetime = Field(default_factory=datetime.now)


class Note(SQLModel, table=True):
    """A message an employee leaves for the owner."""

    __tablename__ = "notes"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id")
    user_name: str
    text: str
    done: bool = False
    created_at: NaiveDatetime = Field(default_factory=datetime.now, index=True)


class ChatMessage(SQLModel, table=True):
    """One line of a conversation with Kanakku Pillai, kept as the transcript."""

    __tablename__ = "chat_messages"

    id: Optional[int] = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True)
    user_name: str
    who: str  # "you" | "ai"
    text: str
    created_at: NaiveDatetime = Field(default_factory=datetime.now, index=True)


class ShopSetting(SQLModel, table=True):
    """The shop's own details, such as the owner's number that customers can call back."""

    __tablename__ = "shop_settings"

    key: str = Field(primary_key=True)
    value: str = ""


class NameScript(SQLModel, table=True):
    """A customer's or product's name written in each language's script, for showing it in that language.

    The stored record keeps one name; these are only how it is shown (Ramesh Kumar, रमेश कुमार, ரமேஷ் குமார்).
    """

    __tablename__ = "name_scripts"

    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str = Field(index=True)  # "customer" | "item"
    name: str = Field(index=True)  # the name as stored
    en: str = ""
    hi: str = ""
    ta: str = ""


class Pin(SQLModel, table=True):
    """Something pinned on the planning board: a chart, a worker's note, a headline or a written card."""

    __tablename__ = "pins"

    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str  # "chart" | "note" | "news" | "text"
    ref: str = ""  # chart name or note id
    body: dict = Field(default_factory=dict, sa_column=Column(JSON))
    x: float = 0  # percent of the board's width
    y: float = 0  # pixels from the top
    color: str = "yellow"
    user_name: str = ""
    created_at: NaiveDatetime = Field(default_factory=datetime.now)


class CustomerEdit(SQLModel, table=True):
    """A change to a customer's name or mobile number, made after the new number was checked with a code.

    Append-only, like the ledger: the customer record may only change to match its latest edit, so every old name
    and number stays on file.
    """

    __tablename__ = "customer_edits"

    id: Optional[int] = Field(default=None, primary_key=True)
    customer_id: int = Field(foreign_key="customers.id", index=True)
    old_name: str
    old_phone: str
    name: str
    phone: str
    user_name: str = ""
    created_at: NaiveDatetime = Field(default_factory=datetime.now)


class PhoneCheck(SQLModel, table=True):
    """A one-time code sent to a mobile number, and the pass given once the right code is typed back."""

    __tablename__ = "phone_checks"

    id: Optional[int] = Field(default=None, primary_key=True)
    phone: str = Field(index=True)
    code_hash: str
    expires_at: NaiveDatetime
    tries: int = 0
    token_hash: str = Field(default="", index=True)  # set once the code was right
    token_expires_at: Optional[NaiveDatetime] = None
    used: bool = False
    created_at: NaiveDatetime = Field(default_factory=datetime.now)


class SupplierEntry(SQLModel, table=True):
    """The shop's account with a vendor: goods bought (what the shop owes) and payments made. Append-only.

    What the shop owes a vendor is never stored: it is the sum of bills minus the sum of payments.
    """

    __tablename__ = "supplier_entries"

    id: Optional[int] = Field(default=None, primary_key=True)
    distributor_id: int = Field(foreign_key="distributors.id", index=True)
    type: str  # "bill" (goods bought) | "payment" (money paid to the vendor)
    amount: float
    mode: Optional[str] = None  # payments: "cash" | "upi" | "bank"
    lines: list = Field(default_factory=list, sa_column=Column(JSON))  # bills: [{item_id, name, qty, unit, rate}]
    note: str = ""
    purchase_id: Optional[int] = None  # the restock order it came from, if any
    user_name: str = ""
    created_at: NaiveDatetime = Field(default_factory=datetime.now, index=True)


class PortalSession(SQLModel, table=True):
    """A customer signed in on the shop's ordering page (opened from the QR code), after a code sent to their phone."""

    __tablename__ = "portal_sessions"

    id: Optional[int] = Field(default=None, primary_key=True)
    token_hash: str = Field(index=True)
    phone: str = Field(index=True)
    name: str
    expires_at: NaiveDatetime
    created_at: NaiveDatetime = Field(default_factory=datetime.now)


class CustomerOrder(SQLModel, table=True):
    """An order a customer placed from their phone. The shop accepts it; the customer chooses how to pay (cash in
    hand, UPI, or on their account); the shop packs it and hands it over. The bill is saved through the same path
    as the counter: when UPI is paid or the account is chosen, or, for cash, when it is handed over."""

    __tablename__ = "customer_orders"

    id: Optional[int] = Field(default=None, primary_key=True)
    phone: str = Field(index=True)
    name: str
    lines: list = Field(default_factory=list, sa_column=Column(JSON))  # [{item_id, name, qty, unit, rate, amount}]
    total: float = 0
    pickup: bool = True  # False: deliver to `address`
    address: str = ""
    note: str = ""
    status: str = Field(default="new", index=True)  # new, accepted, ready, completed, cancelled
    customer_id: Optional[int] = None  # their account in the shop's books (made when they first signed in)
    pay_choice: Optional[str] = None  # what the customer chose on their phone: cash, upi, credit
    paid: bool = False  # the bill is saved: UPI paid, or put on their account; cash is saved when handed over
    pay_mode: Optional[str] = None  # how the bill was saved: cash, upi, credit
    lang: str = "en"  # the customer's language, for the SMS updates
    came_from: str = ""  # network address the order was placed from
    reason: str = ""  # why it was cancelled
    handled_by: str = ""
    created_at: NaiveDatetime = Field(default_factory=datetime.now, index=True)
    updated_at: NaiveDatetime = Field(default_factory=datetime.now)
