"""Demo data. All dates are relative to "now" so the demo never looks stale."""

import random
from datetime import datetime, timedelta

from sqlmodel import Session, delete, select

from .models import Customer, Distributor, Item, Note, ChatMessage, Order, Pin, Purchase, Sale, ShopSetting, ShopWord, Transaction

DISTRIBUTORS = [
    ("Agarwal Traders", "919999900001"),
    ("Shree Balaji Wholesale", "919999900002"),
    ("Mahalaxmi Agency", "919999900003"),
]

# name, qty, unit, price, avg_daily_sales, case_size, distributor index, aliases
ITEMS = [
    ("Maggi", 96, "packet", 14, 15, 48, 0, "maggie,maggy,noodles"),
    ("Parle-G", 15, "packet", 10, 12, 24, 0, "parle ji,parle,parle g biscuit,biscuit"),
    ("Tata Salt", 40, "packet", 28, 5, 24, 1, "namak,salt"),
    ("Aashirvaad Atta", 80, "kg", 52, 12, 10, 1, "atta,aata,aashirvaad,ashirvad atta"),
    ("Sugar", 6, "kg", 45, 4, 10, 0, "cheeni,chini,shakkar,shakar"),
    ("Rice", 120, "kg", 60, 10, 25, 1, "chawal,chaawal,chaval"),
    ("Amul Milk", 10, "packet", 33, 20, 20, 2, "doodh,dudh,milk,amul doodh"),
    ("Surf Excel", 22, "packet", 120, 3, 12, 2, "surf"),
    ("Fortune Oil", 30, "litre", 145, 4, 12, 1, "tel,oil,fortune,fortune tel"),
    ("Britannia Bread", 18, "packet", 45, 5, 12, 0, "bread,double roti"),
    ("Colgate", 25, "piece", 95, 2, 12, 2, "toothpaste,colgate paste"),
    ("Lifebuoy Soap", 48, "piece", 35, 4, 12, 2, "lifebuoy,soap,sabun"),
    ("Toor Dal", 35, "kg", 160, 5, 10, 1, "dal,daal,toor,tur dal,arhar,arhar dal"),
    ("Tea", 20, "packet", 140, 2, 12, 0, "chai,chai patti,chaipatti,chaay patti,chai ki patti"),
    ("Onion", 50, "kg", 40, 8, 25, 1, "pyaaz,pyaz,pyaj,kanda,kaanda"),
]

# name, phone, [(days_ago, type, amount, note)]
CUSTOMERS = [
    ("Ramesh Kumar", "919888800001", [(12, "udhaar", 900, "Ration"), (8, "udhaar", 600, "Atta, tel"), (3, "payment", 250, "Cash")]),
    ("Sunita Verma", "919888800002", [(15, "udhaar", 1500, "Mahine ka ration"), (6, "udhaar", 1280, "Ration"), (2, "payment", 300, "UPI")]),
    ("Sharma ji", "919888800003", [(9, "udhaar", 700, "Doodh, bread"), (4, "udhaar", 360, "Chai, cheeni"), (1, "payment", 200, "Cash")]),
    ("Gupta ji", "919888800004", [(20, "udhaar", 1200, "Ration"), (10, "udhaar", 1040, "Rice, dal"), (5, "payment", 500, "UPI")]),
    ("Imran Khan", "919888800005", [(7, "udhaar", 510, "Soap, surf"), (3, "payment", 200, "Cash"), (0, "udhaar", 120, "Bread, doodh")]),
    ("Lakshmi Devi", "919888800006", [(11, "udhaar", 400, "Ration"), (4, "payment", 250, "Cash")]),
    ("Vijay Yadav", "919888800007", [(18, "udhaar", 1300, "Shaadi ka saaman"), (9, "udhaar", 1100, "Tel, atta"), (6, "payment", 500, "Cash"), (2, "udhaar", 200, "Maggi, chai")]),
    ("Anita Joshi", "919888800008", [(8, "udhaar", 875, "Ration"), (0, "payment", 200, "UPI")]),
]

SHOP_WORDS = [("Pinku ki mummy", "customer", "Sunita Verma"), ("kanda", "item", "Onion")]


def _at(now: datetime, days_ago: int, minutes_before: int) -> datetime:
    """A timestamp on the given day that is never in the future or on another day."""
    day_start = (now - timedelta(days=days_ago)).replace(hour=0, minute=0, second=0, microsecond=0)
    if days_ago == 0:
        return max(day_start, now - timedelta(minutes=minutes_before))
    return day_start + timedelta(hours=10, minutes=minutes_before)


def seed_data(session: Session) -> None:
    now = datetime.now()
    rng = random.Random(42)

    distributors = [Distributor(name=n, phone=p) for n, p in DISTRIBUTORS]
    session.add_all(distributors)
    session.flush()

    items: dict[str, Item] = {}
    for name, qty, unit, price, avg, case_size, dist, aliases in ITEMS:
        item = Item(name=name, qty=qty, unit=unit, price=price, avg_daily_sales=avg,
                    case_size=case_size, aliases=aliases, distributor_id=distributors[dist].id)
        session.add(item)
        items[name] = item

    customers: dict[str, Customer] = {}
    for name, phone, txns in CUSTOMERS:
        customer = Customer(name=name, phone=phone)
        session.add(customer)
        session.flush()
        customers[name] = customer
        for i, (days_ago, kind, amount, note) in enumerate(txns):
            created = _at(now, days_ago, 40 + i * 5)
            mode = ("upi" if note == "UPI" else "cash") if kind == "payment" else None
            session.add(Transaction(customer_id=customer.id, type=kind, amount=amount,
                                    mode=mode, note=note, created_at=created))
            # Today's udhaar is also a credit sale, so the cash/UPI/credit split adds up.
            if days_ago == 0 and kind == "udhaar":
                session.add(Sale(amount=amount, mode="credit", note=f"Udhaar: {name}", created_at=created))
    session.flush()

    # 7 days of past sales history.
    for days_ago in range(1, 8):
        for mode, low, high in (("cash", 1800, 3200), ("upi", 900, 2200), ("credit", 300, 900)):
            for part in range(3):
                session.add(Sale(amount=rng.randrange(low // 3, high // 3, 10), mode=mode,
                                 note="Counter sale", created_at=_at(now, days_ago, part * 150)))

    # A few sales earlier today so the home screen is not empty.
    for minutes, name, qty, mode in ((150, "Aashirvaad Atta", 10, "cash"), (95, "Fortune Oil", 3, "upi"),
                                     (60, "Maggi", 12, "cash"), (25, "Rice", 5, "upi")):
        item = items[name]
        session.add(Sale(item_id=item.id, qty=qty, amount=qty * item.price, mode=mode,
                         created_at=_at(now, 0, minutes)))

    session.add(Order(distributor_id=distributors[1].id, status="Delivered", created_at=_at(now, 3, 0),
                      lines=[{"item_id": items["Rice"].id, "name": "Rice", "qty": 50, "unit": "kg"}]))
    session.add(Order(distributor_id=distributors[2].id, status="Sent", created_at=_at(now, 1, 0),
                      lines=[{"item_id": items["Amul Milk"].id, "name": "Amul Milk", "qty": 2, "unit": "case"}]))

    # Stock bought from suppliers and received, at about 80% of the selling price: the month's expenses.
    for days_ago, dist, lines, paid in ((9, 0, (("Maggi", 96), ("Parle-G", 48)), True), (5, 1, (("Rice", 50), ("Tata Salt", 24)), True),
                                        (2, 1, (("Aashirvaad Atta", 10), ("Fortune Oil", 6)), False)):
        when = _at(now, days_ago, 0)
        session.add(Purchase(distributor_id=distributors[dist].id, status="received", pay_mode="upi" if paid else "later",
                             paid=paid, created_at=when - timedelta(days=1), updated_at=when,
                             lines=[{"item_id": items[n].id, "name": n, "qty": q, "unit": items[n].unit,
                                     "rate": round(items[n].price * 0.8), "note": ""} for n, q in lines]))

    for word, target_type, target_name in SHOP_WORDS:
        target = customers[target_name] if target_type == "customer" else items[target_name]
        session.add(ShopWord(word=word, target_type=target_type, target_id=target.id))

    session.commit()


def seed_if_empty(session: Session) -> None:
    if session.exec(select(Distributor)).first() is None:
        seed_data(session)


def reset_data(session: Session) -> None:
    for model in (Pin, ShopSetting, ChatMessage, Note, Purchase, ShopWord, Order, Sale, Transaction, Item, Customer, Distributor):
        session.exec(delete(model))
    session.commit()
    seed_data(session)
