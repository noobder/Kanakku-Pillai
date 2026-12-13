"""Shop owners' feedback, December 2026: product lines on credit entries and in customers' messages, vendor bills
paid on the spot, every order on the board, several new products on one card, and yes in Tamil."""

import asyncio

from app.live import Relay, said_yes, to_intent
from app.routers.parse import load_context
from app.snapshot import shop_snapshot
from app.views import build_view
from tests.test_board_and_messages import ramesh  # noqa: F401  (fixture)


def item_named(client, name):
    return next(i for i in client.get("/items").json() if i["name"] == name)


def test_a_bill_on_credit_keeps_every_product_with_its_rate(client, monkeypatch):
    monkeypatch.delenv("WHATSAPP_TOKEN", raising=False)
    client.put("/shop", json={"shop_name": "MSM"})
    person = ramesh(client)
    maggi, sugar = item_named(client, "Maggi"), item_named(client, "Sugar")
    lines = [{"item_id": maggi["id"], "qty": 2}, {"item_id": sugar["id"], "qty": 1}]
    assert client.post("/bills", json={"lines": lines, "mode": "credit", "customer_id": person["id"]}).status_code == 201

    entry = client.get(f"/customers/{person['id']}/transactions").json()
    entry = entry[0] if isinstance(entry, list) else entry["transactions"][0]
    assert [(line["name"], line["qty"], line["rate"]) for line in entry["lines"]] == [
        ("Maggi", 2, maggi["price"]), ("Sugar", 1, sugar["price"])]

    # The bill message thanks the customer first, then lists every product with its rate.
    bill = client.post(f"/customers/{person['id']}/message", json={"kind": "bill", "lines": lines, "mode": "credit"}).json()["text"]
    assert bill.startswith("Thank you for shopping at MSM, Ramesh Kumar!")
    assert f"• Maggi 2 packet × ₹{maggi['price']:g} = ₹{2 * maggi['price']:g}" in bill and "• Sugar" in bill
    assert "🙏" not in bill

    # The statement lists the products of each credit entry, with rates.
    statement = client.post(f"/customers/{person['id']}/message", json={"kind": "statement"}).json()["text"]
    assert statement.startswith("Thank you for being our customer at MSM")
    assert "bought on credit" in statement and f"   • Maggi 2 packet × ₹{maggi['price']:g}" in statement


def test_the_assistant_sees_what_each_credit_entry_bought(client, session):
    person = ramesh(client)
    maggi = item_named(client, "Maggi")
    client.post("/bills", json={"lines": [{"item_id": maggi["id"], "qty": 3}], "mode": "credit", "customer_id": person["id"]})
    entries = shop_snapshot(session)["history"]["credit_and_payment_entries"]
    latest = next(e for e in entries if e["customer"] == "Ramesh Kumar" and e["type"] == "udhaar")
    assert latest["products"] == [{"name": "Maggi", "qty": 3, "unit": "packet", "rate": maggi["price"], "amount": 3 * maggi["price"]}]


def test_a_vendor_bill_paid_on_the_spot_adds_nothing_to_what_the_shop_owes(client):
    vendor = client.get("/suppliers").json()[0]
    maggi = item_named(client, "Maggi")
    paid = client.post(f"/suppliers/{vendor['id']}/bills", json={
        "lines": [{"item_id": maggi["id"], "qty": 10, "rate": 2}], "amount": 20, "paid": "cash"}).json()
    assert paid["owed"] == vendor["owed"]
    assert [e["type"] for e in paid["entries"][:2]] == ["payment", "bill"]
    on_credit = client.post(f"/suppliers/{vendor['id']}/bills", json={
        "lines": [{"item_id": maggi["id"], "qty": 10, "rate": 2}], "amount": 20}).json()
    assert on_credit["owed"] == vendor["owed"] + 20
    assert item_named(client, "Maggi")["qty"] == maggi["qty"] + 20  # both went into stock


def test_orders_sent_on_whatsapp_are_on_the_board(client, session):
    maggi = item_named(client, "Maggi")
    client.post("/orders", json={"lines": [{"item_id": maggi["id"], "qty": 5}]})
    view = build_view(session, "orders", {})
    assert any("Maggi 5" in row["lines"] and row["status"] == "sent" for row in view["rows"])


def test_several_new_products_go_on_one_card(session):
    context = load_context(session)
    intent = to_intent({"type": "add_product", "items": [
        {"item": "Turmeric Powder", "qty": 20, "unit": "packet", "price": 10, "warn_below": 5},
        {"item": "Chili Powder", "qty": 20, "unit": "packet", "price": 10, "warn_below": 5}]}, context)
    assert [(line.item, line.qty, line.price, line.warn_below) for line in intent.items] == [
        ("Turmeric Powder", 20, 10, 5), ("Chili Powder", 20, 10, 5)]
    one = to_intent({"type": "add_product", "items": [{"item": "Turmeric Powder", "qty": 20, "price": 10, "warn_below": 0}]}, context)
    assert (one.item, one.qty, one.price, one.warn_below, one.items) == ("Turmeric Powder", 20, 10, 0, [])
    single = to_intent({"type": "add_product", "item": "Jeera", "price": 30, "qty": 5, "warn_below": 2}, context)
    assert single.warn_below == 2


def test_goods_from_a_vendor_say_if_they_were_paid(session):
    context = load_context(session)
    credit = to_intent({"type": "supplier_bill", "customer": "Akash", "amount": 20, "mode": "credit",
                        "items": [{"item": "Maggi", "qty": 10}]}, context)
    assert credit.mode == "credit"
    assert to_intent({"type": "bill", "bill_op": "pay", "mode": "credit"}, context).mode is None  # customers pay cash or UPI


def test_yes_in_tamil_and_hindi_words():
    for yes in ("sari", "seri sari", "aama", "ok podu", "சரி", "ஆமா", "ஓகே", "theek hai", "haan ji", "okay save it"):
        assert said_yes(yes), yes
    for no in ("venam", "illa", "no wait", "வேண்டாம்", "nahi"):
        assert not said_yes(no), no


def test_a_yes_heard_while_the_assistant_starts_talking_still_counts():
    relay = Relay.__new__(Relay)
    relay.heard, relay.heard_over, relay.ai_said = "", "", ""
    relay.ai_said, relay.heard_over = "Shall I save it?", "Yes."  # transcribed just after the reply began
    assert relay.owner_said_yes()
    relay.ai_said, relay.heard_over = "Say yes to save it.", "yes"  # may be the assistant's own voice
    assert not relay.owner_said_yes()
    relay.heard = "ஓகே"
    assert relay.owner_said_yes()
    asyncio.run(asyncio.sleep(0))
