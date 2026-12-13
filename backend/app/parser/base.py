"""Parser interface, intent schema, and the shop context shared by both parsers."""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Literal, Optional

from pydantic import BaseModel, Field

IntentType = Literal[
    "bill",
    "add_credit",
    "record_payment",
    "check_balance",
    "record_sale",
    "stock_check",
    "place_order",
    "daily_summary",
    "add_customer",
    "edit_customer",
    "add_supplier",
    "supplier_bill",
    "pay_supplier",
    "leave_note",
    "open_page",
    "add_product",
    "add_stock",
    "set_stock",
    "set_price",
    "give_discount",
    "send_message",
    "online_order",
    "team_request",
    "restock",
    "pin",
    "show",
    "question",
    "confirm",
    "cancel",
    "unknown",
]


ONLINE_STEPS = ["accept", "ready", "hand_over", "cancel"]  # what the shop does with a customer's online order
# The steps each kind of decision can take (online orders, people asking to join the team, restock orders).
STEPS = {"online_order": ONLINE_STEPS, "team_request": ["approve_admin", "approve_worker", "reject"],
         "restock": ["approve", "confirm", "received", "paid", "cancel"]}
ALL_STEPS = sorted({s for steps in STEPS.values() for s in steps})
PAGES = ["home", "dashboard", "bolo", "udhaar", "stock", "order", "hisaab", "notes", "shabd", "board", "online"]
# What can be pinned on the planning board: a chart, or news / note / text cards.
CHARTS = ["sales_trend", "payment_split", "top_products", "slow_products", "top_credit", "credit_flow"]
PIN_KINDS = CHARTS + ["news", "note", "text", "screen"]  # screen: whatever is on the screen now
# What can be shown on the big screen, from the books (see app/views.py).
VIEWS = ["sales_by_month", "sales_by_day", "customers", "customer", "credit_by_month", "products", "product",
         "notes", "orders", "workers", "worker", "income_expense"]
# What the AI is offered, and what each means inside the app.
PAGE_NAMES = {"home": "home", "dashboard": "dashboard", "credit": "udhaar", "customers": "udhaar",
              "products": "stock", "stock": "stock", "orders": "order", "restock": "order", "suppliers": "order",
              "accounts": "hisaab", "reports": "hisaab", "notes": "notes", "settings": "shabd", "speak": "home",
              "board": "board", "planning": "board", "planning board": "board", "analysis": "board",
              "notice board": "board", "analytics": "board", "sales": "hisaab",
              "online orders": "online", "online order": "online", "customer orders": "online", "qr code": "online",
              "qr": "online", "online": "online"}


def page_id(name) -> str | None:
    """"products", "Products page" or "stock" -> "stock"; None if it is no screen of this app."""
    if not isinstance(name, str):
        return None
    word = name.strip().lower().removesuffix(" page").removesuffix(" screen").strip()
    return word if word in PAGES else PAGE_NAMES.get(word) or PAGE_NAMES.get(word.rstrip("s"))


BILL_OPS = ["add", "remove", "set", "read", "done", "pay", "account", "clear"]


class OrderLine(BaseModel):
    item: str
    qty: float = 1
    unit: Optional[str] = None
    item_id: Optional[int] = None
    price: Optional[float] = None  # add_product: selling price of this product
    warn_below: Optional[float] = None  # add_product: warn when stock falls to this


class Intent(BaseModel):
    type: IntentType = "unknown"
    customer: Optional[str] = None
    item: Optional[str] = None
    qty: Optional[float] = None
    unit: Optional[str] = None
    amount: Optional[float] = None
    price: Optional[float] = None  # selling price, for product changes
    note: Optional[str] = None  # the message for the owner
    page: Optional[str] = None  # which screen to open
    phone: Optional[str] = None  # mobile number, or its last digits, as spoken
    bill_op: Optional[str] = None  # add, remove, set, read, done, pay, account, clear
    mode: Optional[str] = None  # cash or upi, for a bill being paid; supplier_bill: cash, upi or credit (pay later)
    warn_below: Optional[float] = None  # add_product: warn when stock falls to this (0: no warning)
    notify: Optional[bool] = None  # give_discount: also tell the customer on WhatsApp
    chart: Optional[str] = None  # pin: what to put on the board (PIN_KINDS); show: which view (VIEWS)
    period: Optional[str] = None  # show: "YYYY-MM" for a month, or "YYYY-MM-DD/YYYY-MM-DD"
    step: Optional[str] = None  # online_order: ONLINE_STEPS
    order_no: Optional[int] = None  # online_order: the order's number, if said
    candidates: list[int] = Field(default_factory=list)  # several customers fit the name
    items: list[OrderLine] = Field(default_factory=list)
    confidence: float = 0.0
    reply: Optional[str] = None  # written by the AI: an answer, or what it still needs to know
    parser: Literal["llm", "rules"] = "rules"
    llm_error: Optional[str] = None  # why the AI was not used, if it was meant to be
    # Filled in after matching names against the database.
    customer_id: Optional[int] = None
    item_id: Optional[int] = None


@dataclass
class CustomerRef:
    id: int
    name: str
    phone: str = ""


@dataclass
class ItemRef:
    id: int
    name: str
    unit: str = "piece"
    aliases: list[str] = field(default_factory=list)


@dataclass
class ShopContext:
    customers: list[CustomerRef]
    items: list[ItemRef]
    bot_name: str = "Kanakku Pillai"  # what the owner calls the assistant
    shop_name: str = ""  # from Settings; empty until the owner fills it in
    owner_name: str = ""
    suppliers: list[str] = field(default_factory=list)  # vendors the shop buys from


class Parser(ABC):
    @abstractmethod
    def parse(self, text: str, context: ShopContext) -> Intent:
        """Turn one spoken command into an intent. Names may still be unresolved."""
