"""Choose a parser, fall back when needed, then map names to database records."""

import logging
import os
from typing import Callable

from .. import news
from .base import Intent, ShopContext
from .gemini_parser import GeminiError, GeminiParser
from .matching import match_customer, match_item, namesakes
from .rule_parser import RuleParser
from .text import normalize

log = logging.getLogger("kanakku.parser")


def server_key() -> str:
    """Optional key in backend/.env, used when the page does not send one."""
    return os.getenv("GEMINI_API_KEY", "").strip()


def resolve(intent: Intent, context: ShopContext) -> Intent:
    """Attach database ids and canonical names; convert grams to kg."""
    if intent.customer and intent.type != "add_customer":
        several = namesakes(intent.customer, context)
        digits = "".join(c for c in intent.phone or "" if c.isdigit())
        if several and len(digits) >= 3:
            narrowed = [c for c in several if c.phone.endswith(digits[-10:])]
            if len(narrowed) == 1:
                intent.customer, intent.customer_id = narrowed[0].name, narrowed[0].id
                several = []
        elif several:
            intent.candidates = [c.id for c in several]
        if several:
            intent.candidates = [c.id for c in several]
    if intent.customer and not intent.customer_id and not intent.candidates:
        customer = match_customer(intent.customer, context)
        if customer:
            intent.customer, intent.customer_id = customer.name, customer.id
    if intent.item and intent.type == "add_product":
        # A new product is "already there" only on an exact name: "Maggi Masala" is not "Maggi".
        same = next((i for i in context.items if normalize(i.name) == normalize(intent.item)), None)
        if same:
            intent.item, intent.item_id = same.name, same.id
    elif intent.item:
        item = match_item(intent.item, context)
        if item:
            intent.item, intent.item_id = item.name, item.id
            if intent.unit == "g" and item.unit == "kg" and intent.qty:
                intent.qty, intent.unit = intent.qty / 1000, "kg"
    for line in intent.items:
        item = match_item(line.item, context)
        if item:
            line.item, line.item_id = item.name, item.id
            if line.unit == "g" and item.unit == "kg":
                line.qty, line.unit = line.qty / 1000, "kg"
            line.unit = line.unit or item.unit
    return intent


def parse_command(text: str, context: ShopContext, api_key: str | None = None,
                  language: str | None = None, history: list[dict] | None = None,
                  snapshot: Callable[[], dict] | None = None) -> Intent:
    """Gemini works out the meaning; the offline rules cover a missing key or any failure."""
    key = (api_key or "").strip() or server_key()
    problem = None
    if key and text.strip():
        try:
            gemini = GeminiParser(key, language, history)
            intent = resolve(gemini.parse(text, context), context)
            if intent.type == "question" and snapshot:
                data = snapshot()  # figures are sent only for questions
                if news.ASKS_NEWS.search(text):
                    data = {**data, "news": news.news_for_ai(news.topic_of(text), language or "en-IN")}
                intent.reply = gemini.answer(text, data)
            log.info("gemini intent=%s confidence=%.2f", intent.type, intent.confidence)
            return intent
        except GeminiError as error:
            problem = error.code
            log.warning("Gemini failed, using rules: %s", error)
        except Exception as error:  # any failure must leave the demo working
            problem = "unavailable"
            log.warning("Gemini failed, using rules: %s", type(error).__name__)
    intent = resolve(RuleParser().parse(text, context), context)
    intent.llm_error = problem
    return intent
