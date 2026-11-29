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
    created_at: NaiveDatetime = Field(default_factory=datetime.now, index=True)


class Distributor(SQLModel, table=True):
    __tablename__ = "distributors"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    phone: str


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


class ShopWord(SQLModel, table=True):
    __tablename__ = "shop_words"

    id: Optional[int] = Field(default=None, primary_key=True)
    word: str
    target_type: str  # "customer" | "item"
    target_id: int
