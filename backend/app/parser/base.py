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
    "leave_note",
    "open_page",
    "add_product",
    "add_stock",
    "set_stock",
    "set_price",
    "question",
    "confirm",
    "cancel",
    "unknown",
]


PAGES = ["home", "dashboard", "bolo", "udhaar", "stock", "order", "hisaab", "notes", "shabd"]


BILL_OPS = ["add", "remove", "set", "read", "done", "pay", "account", "clear"]


class OrderLine(BaseModel):
    item: str
    qty: float = 1
    unit: Optional[str] = None
    item_id: Optional[int] = None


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
    mode: Optional[str] = None  # cash or upi, for a bill being paid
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
class WordRef:
    word: str
    target_type: str  # "customer" | "item"
    target_name: str


@dataclass
class ShopContext:
    customers: list[CustomerRef]
    items: list[ItemRef]
    shop_words: list[WordRef]


class Parser(ABC):
    @abstractmethod
    def parse(self, text: str, context: ShopContext) -> Intent:
        """Turn one spoken command into an intent. Names may still be unresolved."""
