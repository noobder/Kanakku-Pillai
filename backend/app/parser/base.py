"""Parser interface, intent schema, and the shop context shared by both parsers."""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Literal, Optional

from pydantic import BaseModel, Field

IntentType = Literal[
    "add_credit",
    "record_payment",
    "check_balance",
    "record_sale",
    "stock_check",
    "place_order",
    "daily_summary",
    "add_customer",
    "question",
    "confirm",
    "cancel",
    "unknown",
]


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
