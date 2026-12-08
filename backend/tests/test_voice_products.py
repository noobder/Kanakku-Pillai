"""Changing products by voice. Nothing is saved by parsing; the app confirms first."""

import pytest

from app.parser import parse_command


@pytest.mark.parametrize("text,kind,item,price,qty", [
    ("set price of Maggi to 15", "set_price", "Maggi", 15, None),
    ("Maggi ka price 15 karo", "set_price", "Maggi", 15, None),
    ("मैगी का दाम 15 करो", "set_price", "Maggi", 15, None),
    ("சர்க்கரை விலை 48", "set_price", "Sugar", 48, None),
    ("add 50 Maggi to stock", "add_stock", "Maggi", None, 50),
    ("Maggi 50 packet aaya", "add_stock", "Maggi", None, 50),
    ("received 10 kg sugar", "add_stock", "Sugar", None, 10),
    ("set Maggi stock to 40", "set_stock", "Maggi", None, 40),
    ("new product Dairy Milk price 20 stock 30", "add_product", "Dairy Milk", 20, 30),
    ("add new item Maggi Masala price 18", "add_product", "Maggi Masala", 18, None),
    ("naya saman Jeera price 40 stock 5 kilo", "add_product", "Jeera", 40, 5),
])
def test_product_commands(context, text, kind, item, price, qty):
    intent = parse_command(text, context)
    assert (intent.type, intent.item, intent.price, intent.qty) == (kind, item, price, qty)
    if kind == "add_product":
        assert intent.item_id is None
    else:
        assert intent.item_id


@pytest.mark.parametrize("text,kind", [
    ("Maggi kitna bacha hai", "stock_check"), ("do Maggi becha", "record_sale"),
    ("Parle-G ke 2 case order karo", "place_order"), ("Ramesh ke 500 aaye", "record_payment"),
    ("Ramesh ka 520 udhaar likho", "add_credit"), ("maggi ka price mat badlo 15", "unknown"),
    ("how much is the price of Maggi", "unknown"),
])
def test_other_commands_are_not_mistaken_for_product_changes(context, text, kind):
    assert parse_command(text, context).type in (kind, "stock_check") if kind == "unknown" else \
        parse_command(text, context).type == kind


def test_parsing_changes_nothing(client):
    client.post("/parse", json={"text": "set price of Maggi to 99"})
    assert next(i for i in client.get("/items").json() if i["name"] == "Maggi")["price"] == 14
