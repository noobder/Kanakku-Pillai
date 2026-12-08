"""A customer buying several things: understood, edited, and saved in one go."""

import pytest

from app.parser import parse_command


def stock(client, name):
    return next(i for i in client.get("/items").json() if i["name"] == name)


def test_a_paid_bill_lowers_every_stock(client):
    maggi, sugar = stock(client, "Maggi"), stock(client, "Sugar")
    done = client.post("/bills", json={"mode": "upi", "lines": [{"item_id": maggi["id"], "qty": 2}, {"item_id": sugar["id"], "qty": 1}]})
    assert done.status_code == 201
    assert done.json()["total"] == 2 * maggi["price"] + sugar["price"]
    assert (stock(client, "Maggi")["qty"], stock(client, "Sugar")["qty"]) == (maggi["qty"] - 2, sugar["qty"] - 1)


def test_a_first_time_account_needs_a_number_and_is_all_or_nothing(client):
    maggi, sugar = stock(client, "Maggi"), stock(client, "Sugar")
    lines = [{"item_id": maggi["id"], "qty": 2}, {"item_id": sugar["id"], "qty": 1}]
    body = {"mode": "credit", "customer_name": "Selvi", "lines": lines}
    assert client.post("/bills", json=body).status_code == 400
    too_much = {**body, "customer_phone": "9000000077", "lines": [lines[0], {"item_id": sugar["id"], "qty": 9999}]}
    assert client.post("/bills", json=too_much).status_code == 400
    assert stock(client, "Maggi")["qty"] == maggi["qty"]
    assert not any(c["name"] == "Selvi" for c in client.get("/customers").json())
    saved = client.post("/bills", json={**body, "customer_phone": "9000000077"}).json()
    selvi = next(c for c in client.get("/customers").json() if c["id"] == saved["customer_id"])
    assert (selvi["name"], selvi["balance"]) == ("Selvi", saved["total"])
    note = client.get(f"/customers/{selvi['id']}/transactions").json()[0]["note"]
    assert "Maggi" in note and "Sugar" in note


@pytest.mark.parametrize("said,op", [
    ("customer wants 2 Maggi and 1 kilo sugar", "add"), ("add 3 Maggi to the bill", "add"),
    ("remove sugar", "remove"), ("change Maggi to 4", "set"), ("repeat the list", "read"), ("repeat the order", "read"),
    ("that's all", "done"), ("I am paying by UPI", "pay"), ("add it to my account", "account"),
    ("add it to Ramesh account", "account"), ("clear the bill", "clear"),
])
def test_bill_words_are_told_apart(context, said, op):
    intent = parse_command(said, context)
    assert (intent.type, intent.bill_op) == ("bill", op)


@pytest.mark.parametrize("said,kind", [
    ("Parle-G ke 2 case order karo", "place_order"), ("do Maggi becha", "record_sale"),
    ("add 50 Maggi to stock", "add_stock"), ("set price of Maggi to 15", "set_price"),
    ("Ramesh ka 100 udhaar likho", "add_credit"),
])
def test_other_commands_are_not_taken_for_a_bill(context, said, kind):
    assert parse_command(said, context).type == kind
