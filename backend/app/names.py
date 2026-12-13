"""Customers' and products' names in each language's script, so a Hindi or Tamil screen shows them that way.

The shop's records keep one name each (it is what bills, WhatsApp messages and name matching use). This module only
adds how that name is written in English, Hindi and Tamil: "Ramesh Kumar", "रमेश कुमार", "ரமேஷ் குமார்". The other
spellings are written by Gemini once per name, in the background, and kept in the name_scripts table. Without a key
or a network the screens simply show the stored name.
"""

import logging
import re
import threading
from typing import Callable, Optional

from pydantic import BaseModel
from sqlmodel import Session, select

from .db import engine
from .models import Customer, Item, NameScript

log = logging.getLogger("kanakku.names")
LANGS = ("en", "hi", "ta")
BATCH = 40

PROMPT = """Write each name below in three scripts: en (Latin letters), hi (Hindi, Devanagari) and ta (Tamil script).
- People's names: write how the name sounds; never translate it. Keep words like "ji" (जी, ஜி) and initials.
- Products: write them the way a shopkeeper says them in that language. Brand names keep their sound
  (Amul -> अमूल, அமுல்); everyday grocery words may use the common local word (Sugar -> चीनी, சர்க்கரை).
- hi and ta must not contain any Latin letters; write every word in that script.
- If a name is already in a script, keep it unchanged for that script.
Return every name exactly as given in "name".

Kind: {kind}
Names:
{names}"""


class _Row(BaseModel):
    name: str
    en: str
    hi: str
    ta: str


class _Rows(BaseModel):
    rows: list[_Row]


def _gemini(kind: str, names: list[str], key: Optional[str]) -> list[_Row]:
    from .agent.llm import chat_model

    model = chat_model(key)
    if model is None:
        return []
    asked = PROMPT.format(kind="people" if kind == "customer" else "grocery products", names="\n".join(names))
    return model.with_structured_output(_Rows).invoke(asked).rows


# Tests put a stand-in here; it takes (kind, names, key) and returns rows.
transliterate: Callable[[str, list[str], Optional[str]], list[_Row]] = _gemini

_lock = threading.Lock()
_running = threading.Event()


def _script(text: str) -> str:
    """A Hindi or Tamil spelling with English letters left in is not used (the stored name is shown instead)."""
    text = text.strip()
    return "" if re.search(r"[A-Za-z]", text) else text


def forms(session: Session, lang: str) -> dict[str, str]:
    """Stored name -> how it is written in `lang`, only where that differs."""
    if lang not in LANGS:
        return {}
    found: dict[str, str] = {}
    for row in session.exec(select(NameScript)).all():
        text = getattr(row, lang).strip()
        if text and text != row.name:
            found[row.name] = text
    return found


def missing(session: Session) -> dict[str, list[str]]:
    done = {(r.kind, r.name) for r in session.exec(select(NameScript)).all()}
    customers = {c.name for c in session.exec(select(Customer)).all()}
    items = {i.name for i in session.exec(select(Item).where(Item.active)).all()}
    return {kind: sorted(n for n in names if (kind, n) not in done)
            for kind, names in (("customer", customers), ("item", items))}


def fill(key: Optional[str] = None) -> int:
    """Write the missing spellings now. Returns how many names were added."""
    with _lock:
        added = 0
        with Session(engine) as session:
            for kind, names in missing(session).items():
                for start in range(0, len(names), BATCH):
                    batch = names[start:start + BATCH]
                    asked = set(batch)
                    for row in transliterate(kind, batch, key):
                        if row.name in asked:
                            asked.discard(row.name)
                            session.add(NameScript(kind=kind, name=row.name, en=row.en.strip(), hi=_script(row.hi),
                                                   ta=_script(row.ta)))
                            added += 1
                    session.commit()
        return added


def fill_soon(key: Optional[str] = None) -> None:
    """Fill the missing spellings in the background; does nothing if a fill is already running."""
    if _running.is_set():
        return
    _running.set()

    def run():
        try:
            fill(key)
        except Exception as error:  # no key, no network, quota: the stored names are shown meanwhile
            log.warning("could not write names in other scripts: %s", type(error).__name__)
        finally:
            _running.clear()

    threading.Thread(target=run, daemon=True).start()
