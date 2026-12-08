"""Run-out forecasts from real sales, the history the AI sees, and saved conversations."""

from datetime import date, datetime, timedelta

from app.models import Item, Sale
from app.routers.items import item_out
from app.snapshot import shop_snapshot


def new_item(session, **values):
    item = Item(name="Test Biscuit", qty=20, unit="packet", price=10, avg_daily_sales=1, case_size=10,
                distributor_id=1, **values)
    session.add(item)
    session.commit()
    return item


def sell(session, item, days_ago, qty):
    session.add(Sale(item_id=item.id, qty=qty, amount=qty * 10, mode="cash",
                     created_at=datetime.now() - timedelta(days=days_ago)))
    session.commit()


def test_the_run_out_date_comes_from_the_sales_book(session):
    item = new_item(session)
    assert (item_out(item)["rate_from"], item_out(item)["days_left"]) == ("typed", 20)
    sell(session, item, 0, 5)
    assert item_out(item)["rate_from"] == "typed"  # one day is not enough to judge
    sell(session, item, 9, 35)
    info = item_out(item)
    assert (info["rate_from"], info["per_day"], info["sold_30"], info["days_left"]) == ("sales", 4, 40, 5)
    assert info["runs_out_on"] == (datetime.now() + timedelta(days=5)).date().isoformat()


def test_the_owner_gets_all_history_and_an_employee_does_not(session):
    full, counter = shop_snapshot(session), shop_snapshot(session, full=False)
    history = full["history"]
    assert history["totals_by_day"] and history["totals_by_month"] and history["credit_and_payment_entries"]
    assert "history" not in counter and "today_rupees" not in counter
    assert "919888800002" not in str(full)


def test_conversations_are_saved_by_day_and_person(client):
    client.post("/chat", json={"who": "you", "text": "How much does Ramesh owe?"})
    client.post("/chat", json={"who": "ai", "text": "Ramesh owes 500."})
    today = date.today().isoformat()
    assert [m["who"] for m in client.get("/chat").json()] == ["you", "ai"]
    assert client.get("/chat", params={"day": "2020-01-01"}).json() == []
    assert client.get("/chat/days").json()[0]["day"] == today
    text = client.get("/chat/transcript.txt").text
    assert "Master: How much does Ramesh owe?" in text and "Kanakku Pillai: Ramesh owes 500." in text
