"""Understand a command by its meaning, with Google's Gemini API.

API reference (Interactions API): https://ai.google.dev/gemini-api/docs
Raises GeminiError on any problem; the caller then uses the rule parser.
"""

import json
import os
import re
from typing import Optional

import httpx
from pydantic import BaseModel

from .base import Intent, IntentType, OrderLine, Parser, ShopContext

URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
DEFAULT_MODEL = "gemini-3.5-flash-lite"
TIMEOUT_SECONDS = 8.0
UNITS = ["kg", "g", "litre", "packet", "piece", "case", "dozen"]
CHANGES_DATA = {"add_credit", "record_payment", "record_sale", "place_order", "add_customer"}
MIN_CONFIDENCE = 0.5  # the owner still has to confirm every change

INSTRUCTIONS = """You are the understanding layer of a voice assistant for an Indian kirana (grocery) shop owner.
The owner speaks Tamil, Hindi, English or a mix (Tanglish, Hinglish), in any script, casually and in any word
order, and speech recognition may make small mistakes. Work out what the owner MEANS and wants done. Do not
rely on particular keywords. Reply with JSON only.

type:
- add_credit: a customer took goods or money on credit, so they now owe the shop more.
  "Ramesh took some things, put it on his tab, 200", "शर्मा जी 340 का सामान ले गए, पैसे बाद में देंगे",
  "ரமேஷ் 520 ரூபாய்க்கு பொருள் வாங்கினார், அப்புறம் தருவார்"
- record_payment: a customer paid money to the shop. "Gupta cleared 500 of his dues", "रमेश दो सौ दे गया",
  "குப்தா 500 கொடுத்துட்டார்"
- check_balance: asks how much a customer owes or their account.
- record_sale: goods were sold now and paid for (not on credit).
- stock_check: asks how much of an item is left, or whether it is running out.
- place_order: wants goods ordered from a distributor or supplier, including "we are running out of X, get 2 cases".
- daily_summary: asks about today's business: sales, earnings, collections, total credit.
- confirm / cancel: only a plain yes or no answer to a question, such as "haan", "go ahead", "ஆமா", "leave it".
- add_customer: open an account for a new person, without any amount. "add new customer Meena Kumari".
- question: anything else the owner wants to know about the shop or this app, such as who owes the most, what is
  running low, the price of something, a customer's last purchase, or what the app can do.
- unknown: unrelated talk, or the meaning is not clear enough to act on. Then write `reply`.

Conversation: "Earlier" shows what was just said and what the app answered. If the new words complete or correct
it ("200" after being asked how much, "make it 300", "and for Gupta?"), combine them into one full intent.

reply: only for unknown. One short, friendly sentence in the language chosen in the app: ask for exactly what is
missing, or say what you can help with. Otherwise null.

Rules:
- Money matters: if you are not sure, use unknown or leave the value null. Never invent an amount or a name.
- A negated or postponed instruction ("don't write it", "मत लिखो", "எழுதாதே", "he did not pay") is not an action:
  use unknown.
- If the owner corrects themselves ("500, no sorry, 300"), use the corrected value.
- customer: the person's name as the owner said it, written in Latin letters. Do not complete it, and never
  replace it with a different but similar name from the list (Rakesh is not Ramesh, Mohan Sharma is not Sharma ji).
- item and items[].item: use the item name from the shop list that is meant, in any language
  (சர்க்கரை, चीनी, cheeni = Sugar). If it is not in the list, give the name as said.
- Shop words are the owner's own nicknames and local words; apply them.
- amount is money in rupees. qty is a count or weight of goods. Never put a quantity in amount.
- Understand spoken numbers in all three languages: "saade teen sau" = 350, "paune do sau" = 175,
  "ஐநூற்றி இருபத்தைந்து" = 525.
- unit: kg, g, litre, packet, piece, case, dozen, or null.
- For place_order, list every item in `items`; otherwise `items` is empty.
- confidence: from 0 to 1, how sure you are of the meaning."""


def _nullable(kind: str) -> dict:
    return {"type": [kind, "null"]}


_LINE = {
    "type": "object",
    "properties": {"item": {"type": "string"}, "qty": {"type": "number"}, "unit": _nullable("string")},
    "required": ["item", "qty", "unit"],
}
SCHEMA = {
    "type": "object",
    "properties": {
        "type": {"type": "string", "enum": list(IntentType.__args__)},
        "customer": _nullable("string"),
        "item": _nullable("string"),
        "qty": _nullable("number"),
        "unit": _nullable("string"),
        "amount": _nullable("number"),
        "items": {"type": "array", "items": _LINE},
        "confidence": {"type": "number"},
        "reply": _nullable("string"),
    },
    "required": ["type", "customer", "item", "qty", "unit", "amount", "items", "confidence", "reply"],
}


class GeminiError(Exception):
    """code: bad_key | quota | model | unavailable | bad_reply"""

    def __init__(self, code: str, detail: str = ""):
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code


class _Line(BaseModel):
    item: str
    qty: float = 1
    unit: Optional[str] = None


class _Result(BaseModel):
    type: IntentType
    customer: Optional[str] = None
    item: Optional[str] = None
    qty: Optional[float] = None
    unit: Optional[str] = None
    amount: Optional[float] = None
    items: list[_Line] = []
    confidence: float = 0.0
    reply: Optional[str] = None


def _client() -> httpx.Client:
    return httpx.Client(timeout=TIMEOUT_SECONDS)


def _failure(response: httpx.Response) -> GeminiError:
    try:
        data = response.json()
        if isinstance(data, list):  # a real bad key comes back as [{"error": ...}]
            data = data[0]
        error = data.get("error", {})
        message = str(error.get("message", ""))
        code = str(error.get("code", "")) + " " + str(error.get("status", ""))
    except (ValueError, AttributeError, IndexError):
        message, code = "", ""
    status = response.status_code
    if status in (401, 403) or "api key" in message.lower():
        kind = "bad_key"
    elif status in (402, 429):
        kind = "quota"
    elif status == 404:
        kind = "model"
    else:
        kind = "unavailable"
    return GeminiError(kind, f"HTTP {status} {code.strip()}")  # never includes the key


def _reply_text(data: dict) -> str:
    """The model's text: steps[] of type model_output -> content[] of type text."""
    for step in data.get("steps") or []:
        if step.get("type") == "model_output":
            text = "".join(part.get("text", "") for part in step.get("content") or [] if part.get("type") == "text")
            if text:
                return text
    raise GeminiError("bad_reply", f"no text, status={data.get('status')}")


def _shop_data(context: ShopContext) -> str:
    return json.dumps(
        {
            "customers": [c.name for c in context.customers],
            "items": [{"name": i.name, "unit": i.unit, "also_called": i.aliases} for i in context.items],
            "shop_words": [{"word": w.word, "means": w.target_name, "kind": w.target_type}
                           for w in context.shop_words],
        },
        ensure_ascii=False,
    )


LANGUAGE_NAMES = {"en-IN": "English", "hi-IN": "Hindi (Devanagari script)", "ta-IN": "Tamil (Tamil script)"}

ANSWER_INSTRUCTIONS = """You are the assistant of an Indian kirana shop owner. Answer the question using ONLY the
shop data given. Reply in {language}, in at most three short sentences that sound natural when read aloud. Write
money as plain digits followed by the word for rupees. Never invent a name or a number; if the data does not
contain the answer, say so. You cannot change any data: never claim that you saved, sent or ordered something."""


def _history(history: list[dict] | None) -> str:
    lines = [f"Owner: {turn.get('said', '')[:300]}\nApp: {turn.get('replied', '')[:300]}" for turn in (history or [])[-3:]]
    return "Earlier:\n" + "\n".join(lines) + "\n\n" if lines else ""


def _positive(value: Optional[float]) -> Optional[float]:
    return value if value is not None and 0 < value <= 1_000_000 else None


class GeminiParser(Parser):
    def __init__(self, api_key: str, language: str | None = None, history: list[dict] | None = None):
        self.api_key = api_key.strip()
        self.language = language
        self.history = history
        self.model = os.getenv("GEMINI_MODEL") or DEFAULT_MODEL

    def _ask(self, system: str, said: str, schema: dict | None = None) -> str:
        if not re.fullmatch(r"[\x21-\x7e]{10,200}", self.api_key):
            raise GeminiError("bad_key", "not a key")
        body = {
            "model": self.model,
            "system_instruction": system,
            "input": said,
            "generation_config": {"max_output_tokens": 2048},
            "store": False,  # do not keep the conversation on Google's side
        }
        if schema:
            body["response_format"] = {"type": "text", "mime_type": "application/json", "schema": schema}
        try:
            with _client() as client:
                response = client.post(URL, json=body, headers={"x-goog-api-key": self.api_key})
        except httpx.HTTPError as error:
            raise GeminiError("unavailable", type(error).__name__) from error
        if response.status_code != 200:
            raise _failure(response)
        try:
            return _reply_text(response.json())
        except GeminiError:
            raise
        except (ValueError, AttributeError, TypeError) as error:
            raise GeminiError("bad_reply", type(error).__name__) from error

    def parse(self, text: str, context: ShopContext) -> Intent:
        said = f"{_history(self.history)}Language chosen in the app: {self.language or 'unknown'}\nOwner said: {text}"
        answer = self._ask(f"{INSTRUCTIONS}\n\nShop data:\n{_shop_data(context)}", said, SCHEMA)
        try:
            result = _Result.model_validate_json(answer)
        except ValueError as error:
            raise GeminiError("bad_reply", type(error).__name__) from error
        return self._checked(result)

    def answer(self, text: str, snapshot: dict) -> str:
        """A spoken-style answer to a question, from the shop's current figures."""
        language = LANGUAGE_NAMES.get(self.language or "", "the language of the question")
        system = (f"{ANSWER_INSTRUCTIONS.format(language=language)}\n\n"
                  f"Shop data:\n{json.dumps(snapshot, ensure_ascii=False)}")
        return self._ask(system, f"{_history(self.history)}Question: {text}").strip()[:600]

    @staticmethod
    def _checked(result: _Result) -> Intent:
        """Guard rails that do not depend on the model behaving."""
        confidence = min(max(result.confidence, 0.0), 1.0)
        reply = (result.reply or "").strip()[:300] or None
        if result.type in CHANGES_DATA and confidence < MIN_CONFIDENCE:
            return Intent(parser="llm", confidence=confidence, reply=reply)
        unit = result.unit if result.unit in UNITS else None
        lines = [OrderLine(item=line.item, qty=line.qty, unit=line.unit if line.unit in UNITS else None)
                 for line in result.items if line.item and _positive(line.qty)]
        return Intent(
            type=result.type, customer=result.customer or None, item=result.item or None,
            qty=_positive(result.qty), unit=unit, amount=_positive(result.amount),
            items=lines if result.type == "place_order" else [], confidence=confidence, parser="llm",
            reply=reply if result.type == "unknown" else None,
        )
