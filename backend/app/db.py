"""SQLite engine and session."""

import os
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import text
from sqlmodel import Session, SQLModel, create_engine

from .ledger import protect

BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env")

DATABASE_URL = os.getenv("DATABASE_URL") or f"sqlite:///{(BACKEND_DIR / 'dukaan.db').as_posix()}"

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})


def create_tables() -> None:
    SQLModel.metadata.create_all(engine)
    migrate()
    protect(engine)


# Columns added after the first release: (table, column, definition). Existing data is kept.
ADDED_COLUMNS = [("items", "active", "BOOLEAN NOT NULL DEFAULT 1"),
                 ("items", "reorder_level", "FLOAT NOT NULL DEFAULT 0"),
                 ("distributors", "upi_id", "VARCHAR NOT NULL DEFAULT ''"),
                 ("transactions", "lines", "JSON NOT NULL DEFAULT '[]'"),
                 ("customer_orders", "customer_id", "INTEGER"),
                 ("customer_orders", "pay_choice", "VARCHAR"),
                 ("customer_orders", "paid", "BOOLEAN NOT NULL DEFAULT 0"),
                 ("customer_orders", "lang", "VARCHAR NOT NULL DEFAULT 'en'"),
                 ("customer_orders", "came_from", "VARCHAR NOT NULL DEFAULT ''")]
# Tables of features that were removed: "shop words" (nicknames taught in Settings).
REMOVED_TABLES = ["shop_words"]


def migrate() -> None:
    with engine.begin() as connection:
        for table, column, definition in ADDED_COLUMNS:
            existing = {row[1] for row in connection.execute(text(f"PRAGMA table_info({table})"))}
            if column not in existing:
                connection.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {definition}"))
        for table in REMOVED_TABLES:
            connection.execute(text(f"DROP TABLE IF EXISTS {table}"))


def get_session():
    with Session(engine) as session:
        yield session
