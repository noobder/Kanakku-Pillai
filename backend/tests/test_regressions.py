"""Bugs found by adversarial testing. Most of these once recorded something wrong."""

from concurrent.futures import ThreadPoolExecutor

import pytest

from app.parser import parse_command


@pytest.mark.parametrize("text,name", [
    ("Rakesh ne 200 diye", "Rakesh"),
    ("Mahesh ka 100 udhaar likho", "Mahesh"),
    ("Mohan Sharma ka 100 udhaar", "Mohan Sharma"),
    ("Pooja Verma ka kitna baaki hai", "Pooja Verma"),
])
def test_similar_name_is_not_an_existing_khata(context, text, name):
    intent = parse_command(text, context)
    assert (intent.customer, intent.customer_id) == (name, None)


@pytest.mark.parametrize("text,name", [
    ("arre Ramesh ka 520 udhaar likho", "Ramesh Kumar"),
    ("Ramesh bhai ka 50 udhaar", "Ramesh Kumar"),
    ("Sunitha ka 50 udhaar", "Sunita Verma"),
    ("Anita Joshi ka hisaab", "Anita Joshi"),
])
def test_real_names_still_match(context, text, name):
    assert parse_command(text, context).customer == name


@pytest.mark.parametrize("words,amount", [
    ("saade teen sau", 350), ("sava sau", 125), ("paune do sau", 175), ("sava do sau", 225),
    ("ek sau pachpan", 155), ("pachhattar", 75), ("ninyanve", 99), ("dhai hazaar", 2500),
    ("साढ़े तीन सौ", 350), ("एक सौ पचपन", 155), ("सवा सौ", 125), ("सत्तावन", 57),
])
def test_amounts_in_words(context, words, amount):
    assert parse_command(f"Ramesh ka {words} udhaar", context).amount == amount


@pytest.mark.parametrize("text,amount", [
    ("Ramesh ko 2 packet doodh 66 udhaar", 66),
    ("Ramesh ko 2 maggi udhaar 28 rupaye", 28),
    ("Ramesh ko 2 maggi udhaar", None),
])
def test_quantity_is_not_the_amount(context, text, amount):
    intent = parse_command(text, context)
    assert (intent.type, intent.amount) == ("add_credit", amount)


@pytest.mark.parametrize("text", [
    "Ramesh ka 520 udhaar mat likho", "Ramesh ne 200 nahi diye", "maggi order mat karo",
    "2 maggi nahi becha", "रमेश का 520 उधार मत लिखो",
])
def test_negation_records_nothing(context, text):
    assert parse_command(text, context).type == "unknown"


@pytest.mark.parametrize("text,qty", [("paav kilo cheeni becha", 0.25), ("sava kilo cheeni becha", 1.25)])
def test_fraction_quantities(context, text, qty):
    assert parse_command(text, context).qty == qty


@pytest.mark.parametrize("text,kind", [
    ("haan haan", "confirm"), ("nahi nahi", "cancel"), ("हाँ हाँ", "confirm"),
    ("aaj kitna udhaar diya", "daily_summary"), ("total udhaar kitna hai", "daily_summary"),
    ("Ramesh ka udhaar likho", "add_credit"),
])
def test_other_phrasings(context, text, kind):
    assert parse_command(text, context).type == kind


# --- API ---

def by_name(client, path, name):
    return next(row for row in client.get(path).json() if row["name"] == name)


@pytest.mark.parametrize("amount", ["NaN", "Infinity", "-5", "0.0000001", '"abc"'])
def test_bad_amount_is_a_clean_422(client, amount):
    response = client.post("/transactions", content=f'{{"customer_id":1,"type":"udhaar","amount":{amount}}}',
                           headers={"content-type": "application/json"})
    assert response.status_code == 422
    assert isinstance(response.json()["detail"], str)


def test_same_name_reuses_khata_and_long_name_is_refused(client):
    client.post("/transactions", json={"customer_name": "  ramesh KUMAR ", "type": "udhaar", "amount": 5})
    assert len(client.get("/customers").json()) == 8
    long = client.post("/transactions", json={"customer_name": "z" * 61, "type": "udhaar", "amount": 5})
    assert long.status_code == 422


@pytest.mark.parametrize("item,unit,status", [
    ("Maggi", "kg", 400), ("Maggi", "banana", 400), ("Amul Milk", "litre", 400),
    ("Colgate", "packet", 201), ("Sugar", "g", 201), ("Maggi", "dozen", 201), ("Maggi", None, 201),
])
def test_units_must_fit_the_item(client, item, unit, status):
    row = by_name(client, "/items", item)
    assert client.post("/sales", json={"item_id": row["id"], "qty": 1, "unit": unit}).status_code == status


def test_order_rejects_wrong_unit_and_merges_duplicates(client):
    maggi = by_name(client, "/items", "Maggi")["id"]
    bad = client.post("/orders", json={"lines": [{"item_id": maggi, "qty": 1, "unit": "<script>"}]})
    assert bad.status_code == 400
    orders = client.post("/orders", json={"lines": [{"item_id": maggi, "qty": 1}, {"item_id": maggi, "qty": 2}]})
    assert [(line["name"], line["qty"]) for line in orders.json()[0]["lines"]] == [("Maggi", 3)]


def test_simultaneous_sales_do_not_lose_stock_updates(client):
    rice = by_name(client, "/items", "Rice")
    with ThreadPoolExecutor(12) as pool:
        codes = list(pool.map(
            lambda _: client.post("/sales", json={"item_id": rice["id"], "qty": 3}).status_code, range(50)))
    assert (codes.count(201), codes.count(400)) == (40, 10)  # 120 kg / 3 kg
    assert by_name(client, "/items", "Rice")["qty"] == 0


@pytest.mark.parametrize("origin,status", [
    ("https://evil.example", 403), ("http://localhost:5173", 200), ("http://localhost:8000", 200),
])
def test_only_our_pages_may_change_data(client, origin, status):
    assert client.post("/reset", headers={"Origin": origin}).status_code == status


@pytest.mark.parametrize("word", ["do", "udhaar", "paanch sau", "ka", "haan"])
def test_command_words_cannot_become_shop_words(client, word):
    response = client.post("/shop-words", json={"word": word, "target_type": "item", "target_id": 1})
    assert response.status_code == 400


def test_simultaneous_upi_payments_never_overpay(client):
    with ThreadPoolExecutor(12) as pool:
        codes = list(pool.map(lambda _: client.post("/upi/simulate").status_code, range(150)))
    assert set(codes) <= {200, 409}
    assert min(c["balance"] for c in client.get("/customers").json()) >= 0
