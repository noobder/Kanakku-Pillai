"""A copy of the database every day, kept next to it. The last 14 are kept."""

import asyncio
import logging
import sqlite3
from datetime import date
from pathlib import Path

from .db import engine

log = logging.getLogger("kanakku.backup")
KEEP = 14


def backup_now() -> Path | None:
    source = engine.url.database
    if not source or source == ":memory:" or not Path(source).exists():
        return None
    folder = Path(source).parent / "backups"
    folder.mkdir(exist_ok=True)
    target = folder / f"shop-{date.today().isoformat()}.db"
    # SQLite's own backup, safe while the app is writing.
    with sqlite3.connect(source) as live, sqlite3.connect(target) as copy:
        live.backup(copy)
    for old in sorted(folder.glob("shop-*.db"))[:-KEEP]:
        old.unlink()
    return target


async def backup_daily() -> None:
    while True:
        try:
            await asyncio.to_thread(backup_now)
        except Exception as error:  # a failed backup must never stop the shop
            log.warning("backup failed: %s", type(error).__name__)
        await asyncio.sleep(6 * 60 * 60)
