"""Same-named customers, mobile numbers, and goods taken on credit."""

from app.parser import parse_command
from app.parser.base import CustomerRef, ShopContext


def add(client, name, phone):
    return client.post("/customers", json={"name": name, "phone": phone})


def test_names_may_repeat_but_numbers_may_not(client):
    assert add(client, "Akash", "9000000001").status_code == 201
    assert add(client, "Akash", "9000000002").status_code == 201
    assert add(client, "Other", "9000000001").status_code == 409
    assert add(client, "Nonumber", "").status_code == 400
    by_name = client.post("/transactions", json={"customer_name": "Akash", "type": "udhaar", "amount": 10})
    assert by_name.status_code == 409


def test_a_new_account_needs_a_number(client):
    body = {"customer_name": "Brand New", "type": "udhaar", "amount": 50}
    assert client.post("/transactions", json=body).status_code == 400
    saved = client.post("/transactions", json={**body, "customer_phone": "9000000003"})
    assert saved.json()["customer"]["phone"] == "919000000003"


def test_namesakes_are_asked_about_and_digits_pick_one():
    context = ShopContext([CustomerRef(1, "Akash", "919000000001"), CustomerRef(2, "Akash", "919000000002")], [], [])
    unsure = parse_command("Akash ka 100 udhaar likho", context)
    assert (unsure.customer_id, unsure.candidates) == (None, [1, 2])
    from app.parser import resolve
    from app.parser.base import Intent
    chosen = resolve(Intent(type="add_credit", customer="Akash", amount=100, phone="0002"), context)
    assert (chosen.customer_id, chosen.candidates) == (2, [])


def test_goods_on_credit_lower_the_stock_once(client):
    before = next(i for i in client.get("/items").json() if i["name"] == "Maggi")
    owed = next(c for c in client.get("/customers").json() if c["id"] == 1)["balance"]
    sales = client.get("/summary/today").json()["total_sales"]
    done = client.post("/sales", json={"item_id": before["id"], "qty": 2, "mode": "credit", "customer_id": 1})
    assert done.status_code == 201
    after = next(i for i in client.get("/items").json() if i["name"] == "Maggi")
    assert after["qty"] == before["qty"] - 2
    assert next(c for c in client.get("/customers").json() if c["id"] == 1)["balance"] == owed + 2 * before["price"]
    assert client.get("/summary/today").json()["total_sales"] == sales + 2 * before["price"]


def test_goods_are_noticed_in_a_spoken_credit(context):
    intent = parse_command("Ramesh ko 2 Maggi udhaar", context)
    assert (intent.type, intent.item, intent.qty) == ("add_credit", "Maggi", 2)


def test_only_a_missing_number_may_be_filled_in(client):
    import pytest
    from sqlalchemy import text
    from sqlalchemy.exc import DatabaseError, IntegrityError

    from app.db import engine

    for statement in ("UPDATE customers SET name = 'X' WHERE id = 1", "UPDATE customers SET phone = '1' WHERE phone != ''"):
        with pytest.raises((DatabaseError, IntegrityError)):
            with engine.begin() as connection:
                connection.execute(text(statement))


def test_a_quantity_is_never_taken_as_the_price(context):
    parse = parse_command
    for said in ("Ramesh ko 2 Maggi udhaar do", "Ramesh ko 2 packet Maggi udhaar likho", "add 2 Maggi to Ramesh credit", "ரமேஷ் கணக்கில் 2 மேகி கடன் எழுது"):
        intent = parse(said, context)
        assert (intent.type, intent.qty, intent.amount) == ("add_credit", 2, None), said
    money = parse("Ramesh ko 50 rupaye ka cheeni udhaar do", context)
    assert (money.type, money.amount, money.item) == ("add_credit", 50, None)
