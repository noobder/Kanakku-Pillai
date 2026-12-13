"""The planning board: analysis of sales and credit, and the cards the owner pins up.

Owner and admins only: it is the whole shop's money.
"""

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..auth import admin_user, record
from ..db import get_session
from ..i18n import get_lang, tr
from ..models import Customer, Item, Note, Pin, Purchase, Sale, Transaction, User
from ..news import headlines
from ..views import ALL_VIEWS, ViewError, build_view
from .customers import balance_of

router = APIRouter(tags=["board"])

CHARTS = ["sales_trend", "payment_split", "top_products", "slow_products", "top_credit", "credit_flow"]
COLORS = ["yellow", "pink", "blue", "green", "white"]
MAX_PINS = 40
DAYS = 30


def unit_costs(session: Session, items: dict[int, Item]) -> dict[int, float]:
    """The last rate paid to a supplier, per unit the product is sold in."""
    cost: dict[int, float] = {}
    for purchase in sorted(session.exec(select(Purchase)).all(), key=lambda p: p.created_at):
        for line in purchase.lines:
            item, rate = items.get(line.get("item_id")), line.get("rate")
            if not item or not rate:
                continue
            if line.get("unit") in (None, item.unit):
                cost[item.id] = rate
            elif line.get("unit") == "case" and item.case_size > 1:
                cost[item.id] = rate / item.case_size
    return cost


def analysis(session: Session, days: int = DAYS) -> dict:
    today = date.today()
    start = today - timedelta(days=days - 1)
    sales = session.exec(select(Sale).where(Sale.created_at >= datetime.combine(start, time.min))).all()
    items = {i.id: i for i in session.exec(select(Item)).all()}
    cost = unit_costs(session, items)

    by_day = {(start + timedelta(days=d)).isoformat(): {"cash": 0.0, "upi": 0.0, "credit": 0.0} for d in range(days)}
    products: dict[int, dict] = defaultdict(lambda: {"qty": 0.0, "rupees": 0.0})
    for sale in sales:
        day = by_day.get(sale.created_at.date().isoformat())
        if day is not None and sale.mode in day:
            day[sale.mode] += sale.amount
        if sale.item_id in items:
            products[sale.item_id]["qty"] += sale.qty
            products[sale.item_id]["rupees"] += sale.amount
    trend = [{"date": d, **{k: round(v, 2) for k, v in m.items()}, "total": round(sum(m.values()), 2)}
             for d, m in by_day.items()]
    split = {mode: round(sum(day[mode] for day in trend), 2) for mode in ("cash", "upi", "credit")}

    def product_row(item_id: int, figures: dict) -> dict:
        item = items[item_id]
        row = {"name": item.name, "unit": item.unit, "qty": round(figures["qty"], 2), "rupees": round(figures["rupees"], 2)}
        if item_id in cost:
            row["margin_rupees"] = round(figures["rupees"] - figures["qty"] * cost[item_id], 2)
        return row

    top = sorted(products.items(), key=lambda pair: -pair[1]["rupees"])[:8]
    active = [i for i in items.values() if i.active and i.qty > 0]
    slow = sorted(active, key=lambda i: products[i.id]["qty"] if i.id in products else 0)[:6]

    owing = []
    now = datetime.now()
    entries = session.exec(select(Transaction)).all()
    for customer in session.exec(select(Customer)).all():
        balance = balance_of(session, customer.id)
        if balance <= 0:
            continue
        own = [t for t in entries if t.customer_id == customer.id]
        paid = [t.created_at for t in own if t.type == "payment"]
        since = max(paid) if paid else min(t.created_at for t in own)
        owing.append({"name": customer.name, "balance": balance, "days": (now - since).days})
    owing.sort(key=lambda row: -row["balance"])

    months: dict[str, dict] = {}
    for back in range(5, -1, -1):
        first = (today.replace(day=1) - timedelta(days=31 * back)).replace(day=1)
        months[first.strftime("%Y-%m")] = {"month": first.strftime("%Y-%m"), "given": 0.0, "received": 0.0, "discount": 0.0}
    for t in entries:
        month = months.get(t.created_at.strftime("%Y-%m"))
        if month:
            month["given" if t.type == "udhaar" else "discount" if t.mode == "discount" else "received"] += t.amount

    total = round(sum(split.values()), 2)
    best = max(trend, key=lambda d: d["total"])
    margins = [product_row(i, f).get("margin_rupees") for i, f in products.items()]
    return {
        "days": days,
        "headline": {
            "sales": total,
            "per_day": round(total / days, 2),
            "best_day": best if best["total"] > 0 else None,
            "outstanding": round(sum(row["balance"] for row in owing), 2),
            "customers_owing": len(owing),
            "credit_share": round(100 * split["credit"] / total) if total else 0,
            "profit_estimate": round(sum(m for m in margins if m is not None), 2) if any(m is not None for m in margins) else None,
        },
        "sales_trend": trend,
        "payment_split": split,
        "top_products": [product_row(i, f) for i, f in top],
        "slow_products": [{"name": i.name, "unit": i.unit, "sold": round(products[i.id]["qty"], 2) if i.id in products else 0,
                           "stock": i.qty, "stock_value": round(i.qty * i.price, 2)} for i in slow],
        "top_credit": owing[:8],
        "credit_flow": [{k: round(v, 2) if isinstance(v, float) else v for k, v in m.items()} for m in months.values()],
    }


@router.get("/analysis")
def get_analysis(session: Session = Depends(get_session), _: User = Depends(admin_user)):
    return analysis(session)


@router.get("/news")
def get_news(topic: str = "", lang: str = Depends(get_lang), _: User = Depends(admin_user)):
    return headlines(topic[:80], {"hi": "hi-IN", "ta": "ta-IN"}.get(lang, "en-IN"))


def pin_out(pin: Pin) -> dict:
    return {"id": pin.id, "kind": pin.kind, "ref": pin.ref, "body": pin.body, "x": pin.x, "y": pin.y,
            "color": pin.color, "by": pin.user_name, "created_at": pin.created_at.isoformat()}


@router.get("/views/{name}")
def get_view(name: str, customer: str = "", item: str = "", worker: str = "", month: str = "", from_date: str = "",
             to_date: str = "", spec: str = "", sql: str = "", show: str = "", question: str = "", title: str = "",
             session: Session = Depends(get_session), _: User = Depends(admin_user)):
    try:
        return build_view(session, name, {"customer": customer[:60], "item": item[:60], "worker": worker[:60],
                                          "month": month[:7], "from_date": from_date[:10], "to_date": to_date[:10],
                                          "spec": spec[:1500], "sql": sql[:3000], "show": show[:1500],
                                          "question": question[:400], "title": title[:80]})
    except ViewError as problem:
        raise HTTPException(404 if problem.reason.startswith("no_") else 400, problem.reason)


class ScreenAsk(BaseModel):
    question: str = Field(default="", max_length=400)
    view: Optional[str] = Field(default=None, max_length=40)  # already chosen, such as by the typed command
    customer: Optional[str] = Field(default=None, max_length=60)
    item: Optional[str] = Field(default=None, max_length=60)
    worker: Optional[str] = Field(default=None, max_length=60)
    month: Optional[str] = Field(default=None, max_length=7)
    from_date: Optional[str] = Field(default=None, max_length=10)
    to_date: Optional[str] = Field(default=None, max_length=10)
    # What the screen shows now, so "make it a pie" or "only the top 5" changes it instead of starting again.
    previous: Optional[dict[str, str]] = None


def ask(session: Session, question: str, hint: dict, key: Optional[str], lang: str,
        previous: Optional[dict] = None) -> dict:
    """The data analyst answers any question with its own query and chart; without a model, or if it cannot,
    the screen agent's ready views are used."""
    from ..agent import analyst, screen

    if question.strip() and analyst.available(key):
        found = analyst.run(session, question, key, lang, previous)
        if found["view"]:
            return {"action": "analysis", **found}
        if found["problem"] not in ("failed", "no_model"):  # not about the shop's records: say why
            return {"action": "none", "view": None, "say": "", "problem": found["problem"]}
    return screen.run(session, question, hint, key)


@router.post("/screen")
def ask_screen(body: ScreenAsk, session: Session = Depends(get_session), _: User = Depends(admin_user),
               x_gemini_key: Optional[str] = Header(default=None), lang: str = Depends(get_lang)):
    """What to show for the owner's words: the data analyst's answer, or a ready view."""
    hint = body.model_dump(exclude={"question", "previous"}, exclude_none=True)
    if hint.get("view"):  # a typed command already chose a ready view
        from ..agent import screen

        return screen.run(session, body.question, hint, x_gemini_key)
    return ask(session, body.question, hint, x_gemini_key, lang, body.previous)


class PinIn(BaseModel):
    kind: Literal["chart", "note", "news", "text", "view"]
    ref: str = Field(default="", max_length=40)
    params: dict = Field(default_factory=dict)  # a view: who or which month
    text: str = Field(default="", max_length=400)  # a written card, or a headline
    source: str = Field(default="", max_length=60)  # the headline's website
    color: Optional[str] = None


class PinMove(BaseModel):
    x: Optional[float] = Field(default=None, ge=0, le=100, allow_inf_nan=False)
    y: Optional[float] = Field(default=None, ge=0, le=5000, allow_inf_nan=False)
    color: Optional[str] = None


@router.get("/pins")
def list_pins(session: Session = Depends(get_session), _: User = Depends(admin_user)):
    return [pin_out(p) for p in session.exec(select(Pin).order_by(Pin.id)).all()]


@router.post("/pins", status_code=201)
def add_pin(body: PinIn, session: Session = Depends(get_session), user: User = Depends(admin_user),
            lang: str = Depends(get_lang)):
    pins = session.exec(select(Pin)).all()
    if body.kind == "view":
        if body.ref not in ALL_VIEWS:
            raise HTTPException(400, "Unknown view")
        sizes = {"spec": 1500, "sql": 3000, "show": 1500, "question": 400, "title": 80}
        body.params = {k: str(v)[:sizes.get(k, 60)] for k, v in body.params.items()
                       if k in ("customer", "item", "worker", "month", "from_date", "to_date", "spec", "sql", "show",
                                "question", "title") and v}
    if body.kind in ("chart", "note", "view"):
        same = next((p for p in pins if p.kind == body.kind and p.ref == body.ref
                     and (body.kind != "view" or p.body.get("params") == body.params)), None)
        if same:  # already up: pinning again only brings it back into view
            return pin_out(same)
    if len(pins) >= MAX_PINS:
        raise HTTPException(400, "The board is full. Take some cards down first.")
    card: dict = {}
    if body.kind == "chart":
        if body.ref not in CHARTS:
            raise HTTPException(400, "Unknown chart")
    elif body.kind == "view":
        try:
            shown = build_view(session, body.ref, body.params)
        except ViewError as problem:
            raise HTTPException(404, problem.reason)
        card = {"params": shown["params"], "subject": shown["subject"]}
    elif body.kind == "note":
        note = session.get(Note, int(body.ref)) if body.ref.isdigit() else None
        if not note:
            raise HTTPException(404, tr(lang, "note_not_found"))
        card = {"text": note.text, "author": note.user_name, "date": note.created_at.isoformat()}
    else:
        text = " ".join(body.text.split())
        if not text:
            raise HTTPException(400, tr(lang, "empty_note"))
        card = {"text": text, **({"source": " ".join(body.source.split())} if body.kind == "news" else {})}
    count = len(pins)
    default = {"chart": "white", "view": "white", "note": "yellow", "news": "blue", "text": "pink"}[body.kind]
    pin = Pin(kind=body.kind, ref=body.ref, body=card, user_name=user.name,
              color=body.color if body.color in COLORS else default,
              x=(count % 3) * 33 + 1, y=24 + (count // 3) * 340)
    session.add(pin)
    record(session, "pinned", kind=body.kind)
    session.commit()
    session.refresh(pin)
    return pin_out(pin)


@router.patch("/pins/{pin_id}")
def move_pin(pin_id: int, body: PinMove, session: Session = Depends(get_session), _: User = Depends(admin_user),
             lang: str = Depends(get_lang)):
    pin = session.get(Pin, pin_id)
    if not pin:
        raise HTTPException(404, tr(lang, "pin_not_found"))
    if body.x is not None:
        pin.x = body.x
    if body.y is not None:
        pin.y = body.y
    if body.color in COLORS:
        pin.color = body.color
    session.add(pin)
    session.commit()
    session.refresh(pin)
    return pin_out(pin)


@router.delete("/pins/{pin_id}", status_code=204)
def remove_pin(pin_id: int, session: Session = Depends(get_session), _: User = Depends(admin_user),
               lang: str = Depends(get_lang)):
    pin = session.get(Pin, pin_id)
    if not pin:
        raise HTTPException(404, tr(lang, "pin_not_found"))
    session.delete(pin)
    session.commit()
