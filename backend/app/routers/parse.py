from typing import Optional

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..auth import current_user
from ..db import get_session
from ..models import Customer, Distributor, Item, User
from ..parser import parse_command
from ..parser.gemini_parser import GeminiError, GeminiParser
from ..parser.base import CustomerRef, Intent, ItemRef, ShopContext

router = APIRouter(tags=["parse"])


class Turn(BaseModel):
    said: str = Field(max_length=500)
    replied: str = Field(default="", max_length=800)


class ParseRequest(BaseModel):
    text: str = Field(max_length=500)
    language: Optional[str] = None  # the language chosen in the app
    history: list[Turn] = Field(default_factory=list, max_length=3)  # what was just said and answered


def load_context(session: Session) -> ShopContext:
    customers = [CustomerRef(c.id, c.name, c.phone) for c in session.exec(select(Customer)).all()]
    items = [ItemRef(i.id, i.name, i.unit, [a for a in i.aliases.split(",") if a])
             for i in session.exec(select(Item).where(Item.active)).all()]
    from .shop import assistant_name, shop_details  # imported here: shop imports from customers, which imports this module

    shop = shop_details(session)
    suppliers = [d.name for d in session.exec(select(Distributor).order_by(Distributor.name)).all()]
    return ShopContext(customers, items, assistant_name(session), shop["shop_name"], shop["owner_name"], suppliers)


@router.post("/parse", response_model=Intent)
def parse(request: ParseRequest, session: Session = Depends(get_session),
          x_gemini_key: Optional[str] = Header(default=None), user: User = Depends(current_user)):
    # The key comes from the page with each request; it is never stored or logged.
    # imported here: the snapshot uses other routers, which import this one
    from ..snapshot import shop_snapshot

    return parse_command(request.text, load_context(session), api_key=x_gemini_key, language=request.language,
                         history=[turn.model_dump() for turn in request.history],
                         snapshot=lambda: shop_snapshot(session, full=user.role != "employee"))


@router.post("/gemini/check")
def check_gemini(x_gemini_key: Optional[str] = Header(default=None)):
    """Try one tiny real request, so a wrong key or empty quota shows up when it is saved. Sends no shop data."""
    try:
        GeminiParser(x_gemini_key or "").parse("haan", ShopContext([], []))
    except GeminiError as error:
        return {"ok": False, "error": error.code}
    return {"ok": True, "error": None}
