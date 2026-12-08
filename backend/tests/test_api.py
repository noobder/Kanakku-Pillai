from datetime import date
from urllib.parse import unquote

import pytest



def by_name(client, path, name):
    return next(row for row in client.get(path).json() if row["name"] == name)


def test_seed_data(client):
    customers = client.get("/customers").json()
    assert len(customers) == 8
    assert all(150 <= c["balance"] <= 2500 for c in customers)
    assert [c["balance"] for c in customers] == sorted((c["balance"] for c in customers), reverse=True)
    for c in customers:
        assert 2 <= len(client.get(f"/customers/{c['id']}/transactions").json()) <= 4
    items = client.get("/items").json()
    assert len(items) == 15
    assert sorted(i["name"] for i in items if i["low_stock"]) == ["Amul Milk", "Parle-G", "Sugar"]
    assert len(client.get("/distributors").json()) == 3


def test_docs(client):
    assert client.get("/docs").status_code == 200


def test_parse_endpoint(client):
    body = client.post("/parse", json={"text": "Ramesh ka 520 udhaar likho"}).json()
    assert set(body) >= {"type", "customer", "item", "qty", "unit", "amount", "items", "confidence", "parser"}
    assert (body["type"], body["amount"], body["parser"]) == ("add_credit", 520, "rules")


def test_credit_and_payment_change_balance_and_summary(client):
    ramesh = by_name(client, "/customers", "Ramesh Kumar")
    before = client.get("/summary/today").json()

    added = client.post("/transactions", json={"customer_id": ramesh["id"], "type": "udhaar", "amount": 520})
    assert added.status_code == 201
    assert added.json()["customer"]["balance"] == ramesh["balance"] + 520
    paid = client.post("/transactions", json={"customer_id": ramesh["id"], "type": "payment", "amount": 200})
    assert paid.json()["customer"]["balance"] == ramesh["balance"] + 320

    after = client.get("/summary/today").json()
    assert after["udhaar_given"] == before["udhaar_given"] + 520
    assert after["credit"] == before["credit"] + 520
    assert after["payments_collected"] == before["payments_collected"] + 200
    assert after["total_outstanding"] == before["total_outstanding"] + 320
    assert after["total_sales"] == after["cash"] + after["upi"] + after["credit"]


def test_new_khata_and_validation(client):
    ok = client.post("/transactions", json={"customer_name": "Mohan", "customer_phone": "9000000011", "type": "udhaar", "amount": 100})
    assert ok.json()["customer"]["balance"] == 100
    assert client.post("/transactions", json={"customer_name": "Nobody", "type": "payment", "amount": 5}).status_code == 404
    assert client.post("/transactions", json={"type": "udhaar", "amount": 5}).status_code == 422
    assert client.post("/transactions", json={"customer_id": 1, "type": "udhaar", "amount": -5}).status_code == 422


def test_sale_reduces_stock(client):
    maggi = by_name(client, "/items", "Maggi")
    result = client.post("/sales", json={"item_id": maggi["id"], "qty": 2}).json()
    assert result["sale"]["amount"] == 2 * maggi["price"]
    assert result["item"]["qty"] == maggi["qty"] - 2


def test_sale_more_than_stock_is_refused(client):
    sugar = by_name(client, "/items", "Sugar")
    response = client.post("/sales", json={"item_id": sugar["id"], "qty": 500})
    assert response.status_code == 400
    assert by_name(client, "/items", "Sugar")["qty"] == sugar["qty"]


def test_order_goes_to_supplying_distributor(client):
    parle = by_name(client, "/items", "Parle-G")
    sugar = by_name(client, "/items", "Sugar")
    orders = client.post("/orders", json={"lines": [
        {"item_id": parle["id"], "qty": 2, "unit": "case"},
        {"item_id": sugar["id"], "qty": 10, "unit": "kg"},
    ]}).json()
    assert len(orders) == 1
    assert orders[0]["distributor_name"] == "Agarwal Traders"
    assert orders[0]["whatsapp_url"].startswith("https://wa.me/919999900001?text=")
    assert "Parle-G: 2 case" in unquote(orders[0]["whatsapp_url"])

    patched = client.patch(f"/orders/{orders[0]['id']}", json={"status": "Delivered"})
    assert patched.json()["status"] == "Delivered"
    assert client.patch("/orders/9999", json={"status": "Sent"}).status_code == 404


def test_order_split_across_distributors(client):
    ids = [by_name(client, "/items", n)["id"] for n in ("Sugar", "Rice")]
    orders = client.post("/orders", json={"lines": [{"item_id": i, "qty": 1} for i in ids]}).json()
    assert len(orders) == 2


def test_week_summary(client):
    week = client.get("/summary/week").json()
    assert len(week) == 7
    assert week[-1]["date"] == date.today().isoformat()
    assert all(day["total"] > 0 for day in week)
    assert all(day["total"] == day["cash"] + day["upi"] + day["credit"] for day in week)


@pytest.mark.parametrize("_", range(15))
def test_upi_simulate(client, _):
    before = {c["id"]: c["balance"] for c in client.get("/customers").json()}
    result = client.post("/upi/simulate").json()
    customer = result["customer"]
    assert result["new_balance"] == before[customer["id"]] - result["amount"]
    assert result["new_balance"] >= 0
    latest = client.get(f"/customers/{customer['id']}/transactions").json()[0]
    assert (latest["type"], latest["mode"]) == ("payment", "upi")


def test_shop_words_crud_and_effect(client):
    gupta = by_name(client, "/customers", "Gupta ji")
    created = client.post("/shop-words", json={"word": "Chhotu ke papa", "target_type": "customer",
                                               "target_id": gupta["id"]})
    assert created.status_code == 201
    parsed = client.post("/parse", json={"text": "Chhotu ke papa ka 90 udhaar"}).json()
    assert parsed["customer"] == "Gupta ji"
    assert client.delete(f"/shop-words/{created.json()['id']}").status_code == 204
    assert all(w["word"] != "Chhotu ke papa" for w in client.get("/shop-words").json())


def test_reset(client):
    client.post("/transactions", json={"customer_name": "Temp", "type": "udhaar", "amount": 10})
    assert client.post("/reset").json() == {"ok": True}
    assert len(client.get("/customers").json()) == 8


def test_cors(client):
    response = client.get("/health", headers={"Origin": "http://localhost:5173"})
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
