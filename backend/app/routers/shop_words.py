from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..auth import record
from ..auth import admin_user
from ..db import get_session
from ..i18n import get_lang, tr
from ..models import Customer, Item, ShopWord
from ..parser.numbers import MULTIPLIERS, UNITS, is_number
from ..parser.rule_parser import CANCEL_PHRASES, CONFIRM_PHRASES, KEYWORDS
from ..parser.text import normalize

router = APIRouter(prefix="/shop-words", tags=["shop words"])


class ShopWordIn(BaseModel):
    word: str = Field(min_length=1, max_length=60)
    target_type: Literal["customer", "item"]
    target_id: int


def word_out(session: Session, word: ShopWord) -> dict:
    model = Customer if word.target_type == "customer" else Item
    target = session.get(model, word.target_id)
    return {**word.model_dump(), "target_name": target.name if target else "?"}


@router.get("")
def list_words(session: Session = Depends(get_session)):
    return [word_out(session, w) for w in session.exec(select(ShopWord).order_by(ShopWord.id)).all()]


@router.post("", status_code=201, dependencies=[Depends(admin_user)])
def add_word(body: ShopWordIn, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    key = normalize(body.word)
    if not key:
        raise HTTPException(400, tr(lang, "word_empty"))
    # A word like "do" or "udhaar" would rewrite every command that uses it.
    reserved = KEYWORDS | set(UNITS) | set(MULTIPLIERS)
    if key in CONFIRM_PHRASES | CANCEL_PHRASES or all(t in reserved or is_number(t) for t in key.split()):
        raise HTTPException(400, tr(lang, "word_reserved"))
    model = Customer if body.target_type == "customer" else Item
    if not session.get(model, body.target_id):
        raise HTTPException(404, tr(lang, "target_not_found"))
    # One meaning per word: saving the same word again replaces it.
    for existing in session.exec(select(ShopWord)).all():
        if normalize(existing.word) == key:
            session.delete(existing)
    word = ShopWord(word=body.word.strip(), target_type=body.target_type, target_id=body.target_id)
    session.add(word)
    record(session, "shop_word", word=word.word)
    session.commit()
    session.refresh(word)
    return word_out(session, word)


@router.delete("/{word_id}", status_code=204, dependencies=[Depends(admin_user)])
def delete_word(word_id: int, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    word = session.get(ShopWord, word_id)
    if not word:
        raise HTTPException(404, tr(lang, "word_not_found"))
    session.delete(word)
    session.commit()
