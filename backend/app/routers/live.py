"""The browser's end of the speech-to-speech conversation."""

import asyncio
import re
from datetime import date

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlmodel import Session, select

from .. import call, live
from ..auth import user_for_token
from ..db import engine
from ..models import ChatMessage, Purchase
from ..origins import app_origins
from ..parser import server_key
from ..snapshot import report, shop_snapshot
from .parse import load_context
from .purchases import purchase_out

router = APIRouter()

ALLOWED_ORIGINS = set(app_origins())  # the shop's own address, from the APP_ORIGINS setting


@router.websocket("/live")
async def conversation(socket: WebSocket):
    # HTTP middleware does not see WebSockets, so the origin is checked here.
    origin = socket.headers.get("origin")
    if origin and origin not in ALLOWED_ORIGINS:
        await socket.close(code=1008)
        return
    await socket.accept()
    try:
        # The key arrives in the first message, never in the address.
        start = await asyncio.wait_for(socket.receive_json(), 10)
        with Session(engine) as session:
            user = user_for_token(session, str(start.get("token") or ""))
            full = user is not None and user.role != "employee"
            user_id = user.id if user else None
        if user is None:
            await socket.close(code=1008)
            return
        key = str(start.get("key") or "").strip() or server_key()
        language = str(start.get("language") or "en-IN")
        wanted = start.get("call")  # a practice call about one restock order
    except (asyncio.TimeoutError, ValueError, KeyError, AttributeError, WebSocketDisconnect):
        await socket.close(code=1008)
        return
    if not re.fullmatch(r"[\x21-\x7e]{10,200}", key):
        await socket.send_json({"type": "error", "code": "bad_key"})
        await socket.close()
        return

    def context():
        with Session(engine) as session:
            return load_context(session)

    def snapshot():
        with Session(engine) as session:
            return shop_snapshot(session, full=full)

    def totals(args: dict) -> dict:
        if not full:
            return {"error": "Only the owner or an admin can see these totals."}
        try:
            start, end = date.fromisoformat(str(args.get("from_date"))), date.fromisoformat(str(args.get("to_date")))
        except ValueError:
            return {"error": "Dates must be YYYY-MM-DD."}
        with Session(engine) as session:
            return report(session, start, end, args.get("customer") or None, args.get("item") or None)

    shown: dict = {}  # the last analysis on the screen in this conversation

    def show(args: dict) -> dict:
        """The screen agent (LangGraph) decides and builds what the screen shows."""
        if not full:
            return {"error": "Only the owner or an admin can see this."}
        from .board import ask

        hint = {k: str(args.get(k) or "")[:60] for k in ("view", "customer", "item", "worker", "month", "from_date", "to_date")}
        with Session(engine) as session:
            result = ask(session, str(args.get("request") or "")[:400], hint, key, (language or "en")[:2], shown)
        if result.get("action") == "analysis" and result.get("view"):  # the next request may change this one
            shown.clear()
            shown.update(question=result["view"]["params"]["question"], sql=result["view"]["params"]["sql"],
                         show=result["view"]["params"]["show"])
        if result["action"] == "pin":
            return {"error": "To keep what is on the screen, call shop_action pin with chart = screen."}
        return result["view"] or {"error": f"That cannot be shown: {result['problem'] or 'it is not about the shop.'}"}

    def remember(words: str) -> dict:
        """Earlier conversations, searched by meaning (RAG) as well as by words."""
        from ..agent.knowledge import recall

        with Session(engine) as session:
            found = recall(session, user_id, words, key, 8) if user_id else []
        return {"found": found or said(30, words)}

    def said(limit: int, words: str = "") -> list[str]:
        """This person's own lines, oldest first."""
        with Session(engine) as session:
            query = select(ChatMessage).where(ChatMessage.user_id == user_id)
            for word in words.split()[:5]:
                query = query.where(ChatMessage.text.contains(word))
            found = session.exec(query.order_by(ChatMessage.id.desc()).limit(limit)).all()
        return [f"{m.created_at:%d %b %H:%M} {'They' if m.who == 'you' else 'You'}: {m.text[:200]}" for m in reversed(found)]

    if wanted is None:
        await live.run(socket, key, language, context, snapshot, report=totals,
                       recall=remember, memory=lambda: "\n".join(said(40)), worker=not full, show=show)
    elif full:
        await practice_call(socket, key, language, wanted)
    try:
        await socket.close()
    except RuntimeError:
        pass  # already closed


async def practice_call(socket: WebSocket, key: str, language: str, wanted) -> None:
    purpose = wanted.get("purpose") if isinstance(wanted, dict) else None
    with Session(engine) as session:
        purchase = session.get(Purchase, wanted.get("purchase_id")) if purpose in ("rates", "confirm") else None
        ready = purchase and purchase.status in (("draft", "rates") if purpose == "rates" else ("approved",))
        order = purchase_out(session, purchase, "en") if ready else None
    if not order:
        await socket.send_json({"type": "error", "code": "unavailable"})
        return
    await live.hold(socket, key, lambda: call.setup_message(order, purpose, language),
                    lambda google: call.CallRelay(socket, google, order),
                    opening="(The call has just connected. Greet them and begin.)")
