"""Practice call: Gemini plays the shop's assistant, a person at the laptop plays the salesperson.

This is not a telephone call. Gemini can only suggest what it heard: the rates appear in the
owner's form, and nothing changes until the owner saves and approves them.
"""

from websockets.exceptions import ConnectionClosed
from fastapi import WebSocketDisconnect

from .live import DEFAULT_MODEL, Relay, generation_config
from .parser.gemini_parser import LANGUAGE_NAMES

import logging
import os

log = logging.getLogger("kanakku.call")

TOOLS = [{"functionDeclarations": [
    {"name": "note_rate", "description": "The salesperson stated today's price of one product.",
     "parameters": {"type": "OBJECT", "properties": {
         "item": {"type": "STRING", "description": "Product name from the list"},
         "rate": {"type": "NUMBER", "description": "Rupees for one unit of the ordered measure"},
         "note": {"type": "STRING", "description": "Availability or delivery remark, if any"}},
         "required": ["item", "rate"]}},
    {"name": "end_call", "description": "The conversation is over.",
     "parameters": {"type": "OBJECT", "properties": {
         "agreed": {"type": "BOOLEAN", "description": "True if the salesperson accepted the order"},
         "summary": {"type": "STRING", "description": "One short line for the owner"}},
         "required": ["agreed", "summary"]}},
]}]

COMMON = """You are the ordering assistant of a small Indian grocery shop, talking by voice with {supplier}'s
salesperson. Speak {language} in its everyday spoken form, politely, warmly and unhurried, in short simple
sentences, like a friendly regular customer. Never pressure or rush them and never argue.
- Your first sentence must greet them and say clearly that you are an AI assistant calling on behalf of the shop
  owner. If they prefer to talk to the owner, say the owner will call, thank them and end the call.
- Never promise payment, never share information about the shop's customers or money, and never agree to anything
  that is not in the order below. Say the owner will decide.
- If you did not hear a number clearly, ask again. Never guess a price.
"""

ASK = """Your task: ask today's rate and availability for each product below, one at a time. Call note_rate for each
price you are told. When all are covered, repeat the rates back, thank them, say the owner will confirm soon, then
call end_call.

Products:
{lines}"""

CONFIRM = """Your task: the owner has approved this order. Read it out with quantities and rates, say the total of
{total} rupees and that payment will be {payment}, and ask them to confirm and say when it will arrive. Thank them,
then call end_call with agreed true only if they clearly accepted.

Order:
{lines}"""


def setup_message(purchase: dict, purpose: str, language: str) -> dict:
    lines = "\n".join(
        f"- {line['name']}: {line['qty']:g} {line['unit']}"
        + (f" at {line['rate']:g} rupees per {line['unit']}" if purpose == "confirm" and line["rate"] else "")
        for line in purchase["lines"])
    task = (ASK.format(lines=lines) if purpose == "rates" else CONFIRM.format(
        lines=lines, total=f"{purchase['total']:g}",
        payment="by UPI now" if purchase.get("pay_mode") == "upi" else "later"))
    text = COMMON.format(supplier=purchase["supplier"]["name"],
                         language=LANGUAGE_NAMES.get(language, "English")) + "\n" + task
    return {"setup": {
        "model": f"models/{os.getenv('GEMINI_LIVE_MODEL') or DEFAULT_MODEL}",
        "generationConfig": generation_config(),
        "systemInstruction": {"parts": [{"text": text}]},
        "tools": TOOLS,
        "inputAudioTranscription": {},
        "outputAudioTranscription": {},
    }}


class CallRelay(Relay):
    def __init__(self, browser, google, purchase: dict):
        super().__init__(browser, google, context=None, snapshot=None)
        self.lines = {line["name"].lower(): line for line in purchase["lines"]}

    async def tool(self, call: dict) -> None:
        name, args = call.get("name"), call.get("args") or {}
        try:
            if name == "note_rate":
                line = self.lines.get(str(args.get("item", "")).strip().lower())
                rate = args.get("rate")
                if not line or not isinstance(rate, (int, float)) or not 0 < rate <= 1_000_000:
                    await self.answer_tool(call, {"status": "failed", "message": "Not in the list, or not a price."})
                    return
                await self.tell_browser({"type": "rate", "item_id": line["item_id"], "rate": rate,
                                         "note": str(args.get("note") or "")[:120]})
                await self.answer_tool(call, {"status": "noted"})
            elif name == "end_call":
                await self.tell_browser({"type": "call_ended", "agreed": args.get("agreed") is True,
                                         "summary": str(args.get("summary") or "")[:200]})
                await self.answer_tool(call, {"status": "ok"})
            else:
                await self.answer_tool(call, {"status": "failed", "message": "Unknown function."})
        except (ConnectionClosed, WebSocketDisconnect, RuntimeError):
            pass
