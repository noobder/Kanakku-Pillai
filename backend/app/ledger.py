"""The ledger is append-only: stored records cannot be edited or deleted.

SQLite triggers enforce this inside the database, so no code path and no API call
can rewrite history. New entries can still be added.
"""

from sqlalchemy import text
from sqlalchemy.engine import Engine

# table -> columns that may still change (None: nothing may change)
PROTECTED = {
    "customers": None,
    "transactions": None,
    "sales": None,
    "activity": None,
    "customer_edits": None,
    "supplier_entries": None,
    "orders": "status",  # an order can be marked Delivered; its contents cannot change
}
MESSAGE = "Stored records cannot be changed or deleted"


def _statements() -> dict[str, str]:
    triggers: dict[str, str] = {}
    for table, editable in PROTECTED.items():
        columns = ""
        if editable == "status":
            columns = " OF id, distributor_id, lines, created_at"
        if table == "customers":
            # Two exceptions: a missing mobile number may be filled in, once; and the record may change to match
            # its latest entry in customer_edits (append-only), which keeps the old name and number on file.
            columns, condition = "", (
                " WHEN NOT ((OLD.phone = '' AND NEW.name = OLD.name AND NEW.id = OLD.id) OR (NEW.id = OLD.id AND EXISTS ("
                "SELECT 1 FROM customer_edits e WHERE e.id = (SELECT max(id) FROM customer_edits WHERE customer_id = OLD.id)"
                " AND e.old_name = OLD.name AND e.old_phone = OLD.phone AND e.name = NEW.name AND e.phone = NEW.phone)))")
        else:
            condition = ""
        triggers[f"keep_{table}_update"] = f"BEFORE UPDATE{columns} ON {table}{condition}"
        triggers[f"keep_{table}_delete"] = f"BEFORE DELETE ON {table}"
    return triggers


def protect(engine: Engine) -> None:
    with engine.begin() as connection:
        for name, when in _statements().items():
            connection.execute(text(f"DROP TRIGGER IF EXISTS {name}"))  # a newer rule replaces an older one
            connection.execute(text(
                f"CREATE TRIGGER IF NOT EXISTS {name} {when} BEGIN SELECT RAISE(ABORT, '{MESSAGE}'); END"))


def unprotect(engine: Engine) -> None:
    """Only for the demo reset, which is switched off unless ALLOW_DEMO_RESET=1."""
    with engine.begin() as connection:
        for name in _statements():
            connection.execute(text(f"DROP TRIGGER IF EXISTS {name}"))
