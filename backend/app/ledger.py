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
    "orders": "status",  # an order can be marked Delivered; its contents cannot change
}
MESSAGE = "Stored records cannot be changed or deleted"


def _statements() -> dict[str, str]:
    triggers: dict[str, str] = {}
    for table, editable in PROTECTED.items():
        columns = ""
        if editable == "status":
            columns = " OF id, distributor_id, lines, created_at"
        triggers[f"keep_{table}_update"] = f"BEFORE UPDATE{columns} ON {table}"
        triggers[f"keep_{table}_delete"] = f"BEFORE DELETE ON {table}"
    return triggers


def protect(engine: Engine) -> None:
    with engine.begin() as connection:
        for name, when in _statements().items():
            connection.execute(text(
                f"CREATE TRIGGER IF NOT EXISTS {name} {when} BEGIN SELECT RAISE(ABORT, '{MESSAGE}'); END"))


def unprotect(engine: Engine) -> None:
    """Only for the demo reset, which is switched off unless ALLOW_DEMO_RESET=1."""
    with engine.begin() as connection:
        for name in _statements():
            connection.execute(text(f"DROP TRIGGER IF EXISTS {name}"))
