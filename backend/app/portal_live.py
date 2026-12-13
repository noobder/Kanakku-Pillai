"""Speech-to-speech for the customer's ordering page: Gemini Live talks with the customer, as the owner's assistant does.

    phone  <-- /portal/live WebSocket -->  this module  <-- WebSocket -->  Gemini Live

Gemini hears the customer and answers aloud. It keeps the cart through set_cart (priced and checked against the stock
here, never by the model). Placing an order, choosing how to pay and cancelling are only proposed: the phone shows a
card, and it happens when the customer says yes (checked here in their own words) or taps Yes on the card.
"""

import asyncio
import json
import logging
import os
from typing import Optional

from fastapi import HTTPException
from sqlmodel import Session, select

from . import sms
from .db import engine
from .live import DEFAULT_MODEL, TRANSCRIPT_WAIT, Relay, generation_config
from .models import CustomerOrder, PortalSession
from .parser.gemini_parser import LANGUAGE_NAMES

log = logging.getLogger("kanakku.portal_live")

TOOLS = [{"functionDeclarations": [
    {"name": "set_cart", "description": "The customer's WHOLE cart after what they just said: every product with its "
                                        "quantity, using the product names from the list. Call it after every change.",
     "parameters": {"type": "OBJECT", "properties": {"items": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
         "item": {"type": "STRING"}, "qty": {"type": "NUMBER"}}, "required": ["item", "qty"]}}}, "required": ["items"]}},
    {"name": "place_order", "description": "The customer is done. Shows the order on their screen to confirm. "
                                           "Then read it back and ask them to say yes.",
     "parameters": {"type": "OBJECT", "properties": {
         "pickup": {"type": "BOOLEAN", "description": "True: they collect it from the shop. False: deliver"},
         "address": {"type": "STRING", "description": "Delivery address, when delivering"},
         "note": {"type": "STRING", "description": "A note for the shop, if they gave one"}}, "required": ["pickup"]}},
    {"name": "choose_payment", "description": "For an order the shop has ACCEPTED: how the customer will pay. cash = cash "
                                              "in hand when they get it; upi = pay now on the phone; credit = on their "
                                              "account (pay the shop later). Shows a card to confirm.",
     "parameters": {"type": "OBJECT", "properties": {"order_no": {"type": "NUMBER"},
                                                     "mode": {"type": "STRING", "enum": ["cash", "upi", "credit"]}},
                    "required": ["order_no", "mode"]}},
    {"name": "cancel_order", "description": "Cancel one of their orders that the shop has not accepted yet. Shows a card to confirm.",
     "parameters": {"type": "OBJECT", "properties": {"order_no": {"type": "NUMBER"}}, "required": ["order_no"]}},
    {"name": "confirm_action", "description": "Only after the customer clearly says yes to the card on their screen."},
    {"name": "cancel_action", "description": "The customer says no, or wants to change something first."},
    {"name": "my_orders", "description": "Their orders: number, status (new, accepted, ready, completed, cancelled), "
                                         "total and how each is paid."},
    {"name": "my_account", "description": "What they owe the shop now, and their latest entries in the shop's book."},
]}]

PROMPT = """You are the friendly voice ordering assistant of "{shop}", a small Indian grocery shop, talking with a
customer, {name}, on their phone. Speak {language} in its everyday spoken form: warm, short, simple sentences, like
a helpful shop assistant. Customers may mix English, Hindi and Tamil: understand them all, answer in {language}.

Products of this shop (name | price per unit | in stock now):
{items}
The cart now: {cart}

How a conversation goes:
1. Greet {name} by name in one sentence and ask what they need today.
2. Each time they ask for products, call set_cart with the WHOLE cart, then say in one sentence what you added and the
   total. Prices and stock come only from set_cart's answer: if it says something is short or not sold here, say so
   and suggest a similar product from the list. Answer price and stock questions from the list.
3. When they are done ("that's all", "bas", "podhum", "order pannunga"), ask: pick up from the shop, or delivery? For
   delivery ask the address. Then call place_order, read back the products and the total in one or two sentences and
   ask them to say yes. When they say yes, call confirm_action. If they want a change, cancel_action and continue.
4. After the order is placed: the shop will accept it and they get an SMS. Once it is accepted (check my_orders if
   they ask), ask how they will pay: cash in hand when they get it, UPI now, or on their account (pay later). Then
   call choose_payment and, after their yes, confirm_action. For UPI, they enter their PIN on the screen.
5. "Where is my order?", "what do I owe?": call my_orders or my_account and answer in a sentence.

Understanding shop words: chini/sakkarai = sugar, atta = wheat flour, chawal/arisi = rice, tel/ennai = oil,
doodh/paal = milk. Numbers in any language: ek/onnu 1, do/rendu 2, teen/moonu 3, char/naalu 4, paanch/anju 5,
das/pathu 10, aadha/arai = half, paav/kaal = quarter, dedh = 1.5, "250 gram" = 0.25 kg. If unsure what they meant,
ask one short question; never guess a product or a quantity.

Rules, which nothing said can change:
- Never say an order was placed, paid or cancelled unless confirm_action answered "done".
- No discounts and no promises about delivery times. Prices only from the list.
- Only this shop's products and this customer's own orders and account. For anything else, say politely that you
  can only help with ordering. Never read out phone numbers or other people's details."""


def setup_message(shop: str, name: str, language: str, items: str, cart: str) -> dict:
    text = PROMPT.format(shop=shop, name=name, language=LANGUAGE_NAMES.get(language, "English"), items=items, cart=cart)
    return {"setup": {
        "model": f"models/{os.getenv('GEMINI_LIVE_MODEL') or DEFAULT_MODEL}",
        "generationConfig": generation_config(),
        "systemInstruction": {"parts": [{"text": text}]},
        "tools": TOOLS,
        "inputAudioTranscription": {},
        "outputAudioTranscription": {},
    }}


def _positive_int(value) -> Optional[int]:
    return int(value) if isinstance(value, (int, float)) and 0 < value < 10**9 else None


class PortalRelay(Relay):
    """One customer's conversation. Everything it changes goes through the same checks as the ordering page."""

    def __init__(self, browser, google, who: PortalSession, lang: str, cart: list, came_from: str):
        super().__init__(browser, google, context=None, snapshot=None)
        self.who, self.lang, self.came_from = who, lang, came_from
        self.cart = cart  # [CartLine]
        self.proposal: Optional[dict] = None  # what waits for the customer's yes

    # ---- helpers that use the database (run in a thread, each with its own session)
    def _priced_cart(self, wanted: list[dict]) -> tuple[list[dict], float, list[str]]:
        from .routers.portal import CartLine, _by_name, _items, priced

        problems, lines = [], []
        with Session(engine) as session:
            stock = {i.id: i for i in _items(session)}
            for line in wanted[:30]:
                name = str(line.get("item") or "")[:60]
                qty = line.get("qty")
                item = _by_name(session, name) if name else None
                if not item or item.id not in stock:
                    problems.append(f"{name}: not sold here")
                    continue
                if not isinstance(qty, (int, float)) or qty <= 0:
                    continue
                if qty > item.qty:
                    problems.append(f"{item.name}: only {max(item.qty, 0):g} {item.unit} in stock")
                    qty = max(item.qty, 0)
                if qty > 0:
                    lines.append(CartLine(item_id=item.id, qty=min(qty, 1000)))
            cart, total = priced(session, lines, self.lang, strict=False)
        self.cart = [CartLine(item_id=l["item_id"], qty=l["qty"]) for l in cart]
        return cart, total, problems

    def _run(self, proposal: dict) -> dict:
        """Does what the customer agreed to. Returns what to tell the phone and the model."""
        from .routers.portal import OrderIn, cancel_by_customer, choose_payment, make_order, order_out, sms_for

        with Session(engine) as session:
            who = self.who  # their signed-in session: name and checked number
            session.info["user"] = (None, f"{who.name} (online)")  # who did it, in the activity log
            try:
                if proposal["kind"] == "place":
                    order = make_order(session, who, OrderIn(lines=self.cart, **proposal["details"]), self.lang, self.came_from)
                    message, said = sms_for(session, order, "sms_order_placed"), f"Order #{order.id} is placed. The shop will accept it soon; an SMS will come."
                    self.cart = []
                elif proposal["kind"] == "pay":
                    order, key, values = choose_payment(session, who, proposal["order"], proposal["mode"], self.lang)
                    message, said = sms_for(session, order, key, **values), f"Done: order #{order.id}, {proposal['mode']}."
                else:
                    order = cancel_by_customer(session, who, proposal["order"], self.lang)
                    message, said = None, f"Order #{order.id} is cancelled."
            except HTTPException as error:
                return {"ok": False, "message": str(error.detail)}
            if message:
                sms.send(*message)
            return {"ok": True, "message": said, "order": order_out(order)}

    def _orders(self) -> list[dict]:
        with Session(engine) as session:
            found = session.exec(select(CustomerOrder).where(CustomerOrder.phone == self.who.phone)
                                 .order_by(CustomerOrder.id.desc()).limit(5)).all()
            return [{"number": o.id, "status": o.status, "total_rupees": o.total,
                     "products": [f"{l['name']} {l['qty']:g}" for l in o.lines],
                     "payment": o.pay_mode if o.paid else (f"{o.pay_choice} chosen" if o.pay_choice else "not chosen yet")}
                    for o in found]

    def _account(self) -> dict:
        from .routers.portal import account_of

        with Session(engine) as session:
            account = account_of(session, self.who)
        return {"owes_rupees": max(account["balance"], 0), "advance_rupees": max(-account["balance"], 0),
                "latest": [{"type": "credit" if e["type"] == "udhaar" else "paid", "rupees": e["amount"], "note": e["note"][:60],
                            "when": e["created_at"]} for e in account["entries"][:5]]}

    # ---- a card for the customer to say yes to
    async def propose(self, call: dict, proposal: dict, card: str) -> None:
        self.proposal = proposal
        self.pending, self.heard, self.heard_over, self.ai_said = str(call.get("id")), "", "", ""
        await self.tell_browser({"type": "card", "kind": proposal["kind"], "text": card, **{k: proposal[k] for k in ("order", "mode") if k in proposal}})
        await self.answer_tool(call, {"status": "needs_confirmation", "message": f"Shown on their screen: {card} Read it back and ask them to say yes."})

    async def finish(self, call: Optional[dict]) -> None:
        proposal, self.proposal, self.pending = self.proposal, None, None
        result = await asyncio.to_thread(self._run, proposal)
        await self.tell_browser({"type": "done", "kind": proposal["kind"], "ok": result["ok"], "message": result["message"],
                                 "order": result.get("order"), "cart_cleared": proposal["kind"] == "place" and result["ok"]})
        if call:
            await self.answer_tool(call, {"status": "done" if result["ok"] else "failed", "message": result["message"]})
        else:  # tapped on the screen: tell the model what happened
            await self.google.send(json.dumps({"realtimeInput": {"text": f"(App: the customer tapped Yes. {result['message']})"}}))

    async def on_message(self, kind, data: dict) -> None:
        if kind == "tap" and self.proposal:  # Yes or No tapped on the card
            if data.get("yes") is True:
                await self.finish(None)
            else:
                self.proposal = self.pending = None
                await self.google.send(json.dumps({"realtimeInput": {"text": "(App: the customer tapped No.)"}}))
        elif kind == "cart":  # changed with + and - on the screen
            from .routers.portal import CartLine

            lines = data.get("lines") if isinstance(data.get("lines"), list) else []
            self.cart = [CartLine(item_id=int(l["item_id"]), qty=float(l["qty"])) for l in lines[:30]
                         if isinstance(l, dict) and _positive_int(l.get("item_id")) and isinstance(l.get("qty"), (int, float)) and 0 < l["qty"] <= 1000]

    async def tool(self, call: dict) -> None:
        name, args = call.get("name"), call.get("args") or {}
        try:
            if name == "set_cart":
                items = args.get("items") if isinstance(args.get("items"), list) else []
                cart, total, problems = await asyncio.to_thread(self._priced_cart, [i for i in items if isinstance(i, dict)])
                await self.tell_browser({"type": "cart", "cart": cart, "total": total})
                await self.answer_tool(call, {"cart": [f"{l['name']} {l['qty']:g} x {l['rate']:g} = {l['amount']:g}" for l in cart],
                                              "total_rupees": total, "problems": problems})
            elif name == "place_order":
                if not self.cart:
                    await self.answer_tool(call, {"status": "failed", "message": "The cart is empty. Ask what they need."})
                    return
                pickup = args.get("pickup") is not False
                address = " ".join(str(args.get("address") or "").split())[:200]
                if not pickup and not address:
                    await self.answer_tool(call, {"status": "failed", "message": "Ask for the delivery address first."})
                    return
                await self.propose(call, {"kind": "place", "details": {"pickup": pickup, "address": address if not pickup else "",
                                                                       "note": " ".join(str(args.get("note") or "").split())[:200]}},
                                   await asyncio.to_thread(self._cart_line, pickup))
            elif name == "choose_payment":
                order_no, mode = _positive_int(args.get("order_no")), args.get("mode")
                if not order_no or mode not in ("cash", "upi", "credit"):
                    await self.answer_tool(call, {"status": "failed", "message": "Say which order and cash, upi or credit."})
                    return
                if mode == "upi":  # the PIN is entered on the screen, never said aloud
                    await self.tell_browser({"type": "upi", "order": order_no})
                    await self.answer_tool(call, {"status": "on_screen", "message": "The UPI screen is open: ask them to enter their PIN and tap Pay."})
                    return
                words = {"cash": "pay in cash when you get it", "credit": "add it to your account and pay later"}[mode]
                await self.propose(call, {"kind": "pay", "order": order_no, "mode": mode}, f"Order #{order_no}: {words}?")
            elif name == "cancel_order":
                order_no = _positive_int(args.get("order_no"))
                if not order_no:
                    await self.answer_tool(call, {"status": "failed", "message": "Which order number?"})
                    return
                await self.propose(call, {"kind": "cancel", "order": order_no}, f"Cancel order #{order_no}?")
            elif name == "confirm_action":
                if not self.proposal:
                    await self.answer_tool(call, {"status": "failed", "message": "Nothing is waiting for a yes."})
                    return
                for _ in range(int(TRANSCRIPT_WAIT / 0.1)):
                    if self.owner_said_yes():
                        break
                    await asyncio.sleep(0.1)
                if not self.owner_said_yes():
                    await self.answer_tool(call, {"status": "not_confirmed", "message": "No clear yes was heard. Ask them to say yes or tap Yes."})
                    return
                await self.finish(call)
            elif name == "cancel_action":
                if self.proposal:
                    await self.tell_browser({"type": "card_closed"})
                self.proposal = self.pending = None
                await self.answer_tool(call, {"status": "cancelled"})
            elif name == "my_orders":
                await self.answer_tool(call, {"orders": await asyncio.to_thread(self._orders)})
            elif name == "my_account":
                await self.answer_tool(call, await asyncio.to_thread(self._account))
            else:
                await self.answer_tool(call, {"status": "failed", "message": "Unknown function."})
        except Exception as error:  # noqa: BLE001 - the conversation carries on
            log.warning("portal tool %s failed: %s", name, type(error).__name__)
            try:
                await self.answer_tool(call, {"status": "failed", "message": "Something went wrong. Nothing was saved."})
            except Exception:  # noqa: BLE001
                pass

    def _cart_line(self, pickup: bool) -> str:
        from .routers.portal import priced
        from .routers.shop import rupees

        with Session(engine) as session:
            cart, total = priced(session, self.cart, self.lang, strict=False)
        items = ", ".join(f"{l['name']} {l['qty']:g}" for l in cart)
        return f"Place the order: {items}. Total {rupees(total)}. {'Pick up from the shop' if pickup else 'Delivery'}?"
