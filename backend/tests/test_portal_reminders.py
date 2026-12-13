"""Customers ordering from their phone (QR code), the shop handling those orders, payment reminders by the shop's own
limits, and workers sending customers their messages."""

from fastapi.testclient import TestClient

from app.live import WORKER_ACTIONS
from app.main import app
from app.snapshot import shop_snapshot
from tests.test_board_and_messages import anonymous, ramesh  # noqa: F401  (fixtures)
from tests.test_board_and_messages import worker_headers as worker_login


def customer_signed_in(client, phone="9876512345", name="Priya"):
    """A customer on their own phone: no staff sign-in, only the code sent to their number."""
    phone_client = TestClient(app)
    sent = phone_client.post("/portal/code", json={"phone": phone}).json()
    assert sent["sent_by"] == "demo"
    login = phone_client.post("/portal/login", json={"phone": phone, "code": sent["demo_code"], "name": name})
    assert login.status_code == 200, login.text
    phone_client.headers["X-Portal-Token"] = login.json()["token"]
    return phone_client


def item_named(client, name):
    return next(i for i in client.get("/items").json() if i["name"] == name)


def test_a_customer_orders_from_their_phone_and_the_shop_hands_it_over(client):
    shopper = customer_signed_in(client)
    assert shopper.get("/portal/items").status_code == 200
    assert TestClient(app).get("/portal/items").status_code == 401  # nothing without signing in
    maggi, sugar = item_named(client, "Maggi"), item_named(client, "Sugar")

    # The assistant works without the AI too: the cart comes back priced from the product list.
    said = shopper.post("/portal/assistant", json={"text": "2 maggi and 1 kilo sugar"}).json()
    assert {(l["name"], l["qty"]) for l in said["cart"]} == {("Maggi", 2), ("Sugar", 1)}
    assert said["total"] == 2 * maggi["price"] + sugar["price"] and said["by"] == "rules"
    removed = shopper.post("/portal/assistant", json={"text": "remove sugar", "cart": [
        {"item_id": l["item_id"], "qty": l["qty"]} for l in said["cart"]]}).json()
    assert [l["name"] for l in removed["cart"]] == ["Maggi"]

    # More than the stock is refused when ordering; a delivery needs an address.
    too_much = shopper.post("/portal/orders", json={"lines": [{"item_id": maggi["id"], "qty": maggi["qty"] + 1}]})
    assert too_much.status_code == 400
    assert shopper.post("/portal/orders", json={"lines": [{"item_id": maggi["id"], "qty": 1}], "pickup": False}).status_code == 400
    order = shopper.post("/portal/orders", json={"lines": [{"item_id": maggi["id"], "qty": 2}, {"item_id": sugar["id"], "qty": 1}],
                                                 "note": "after 6 pm"}).json()
    assert order["status"] == "new" and order["total"] == said["total"]

    # The shop sees it, accepts it, packs it, and hands it over on the customer's account.
    assert any(o["id"] == order["id"] for o in client.get("/customer-orders").json())
    assert client.post(f"/customer-orders/{order['id']}/ready").status_code == 400  # accept first
    assert client.post(f"/customer-orders/{order['id']}/accept").json()["status"] == "accepted"
    assert shopper.post(f"/portal/orders/{order['id']}/cancel").status_code == 400  # too late for the customer
    assert client.post(f"/customer-orders/{order['id']}/ready").json()["status"] == "ready"
    assert shopper.get("/portal/orders").json()[0]["status"] == "ready"  # the customer follows it
    done = client.post(f"/customer-orders/{order['id']}/complete", json={"mode": "credit"}).json()
    assert done["status"] == "completed" and done["pay_mode"] == "credit"
    priya = next(c for c in client.get("/customers").json() if c["id"] == done["customer_id"])
    assert priya["name"] == "Priya" and priya["phone"] == "919876512345" and priya["balance"] == order["total"]
    assert item_named(client, "Maggi")["qty"] == maggi["qty"] - 2  # stock went down through the bill


def test_customers_see_only_their_own_orders_and_can_cancel_new_ones(client, session):
    first, second = customer_signed_in(client, "9876500011", "Anu"), customer_signed_in(client, "9876500022", "Babu")
    maggi = item_named(client, "Maggi")
    order = first.post("/portal/orders", json={"lines": [{"item_id": maggi["id"], "qty": 1}]}).json()
    assert second.get("/portal/orders").json() == []
    assert second.post(f"/portal/orders/{order['id']}/cancel").status_code == 404
    assert any(o["customer"] == "Anu" for o in shop_snapshot(session)["online_orders"])  # the assistant knows
    cancelled = first.post(f"/portal/orders/{order['id']}/cancel")
    assert cancelled.json().get("status") == "cancelled", cancelled.text
    # A known customer signs in under the name the shop has for them.
    known = ramesh(client)
    phone = TestClient(app)
    code = phone.post("/portal/code", json={"phone": known["phone"]}).json()
    assert code["known"] and code["name"] == "Ramesh Kumar"
    assert phone.post("/portal/login", json={"phone": known["phone"], "code": code["demo_code"]}).json()["name"] == "Ramesh Kumar"


def test_wrong_codes_do_not_sign_in(client):
    phone = TestClient(app)
    phone.post("/portal/code", json={"phone": "9876500033"})
    assert phone.post("/portal/login", json={"phone": "9876500033", "code": "000000", "name": "X"}).status_code in (400, 429)
    fresh = TestClient(app)
    sent = fresh.post("/portal/code", json={"phone": "9876500044"}).json()
    assert fresh.post("/portal/login", json={"phone": "9876500044", "code": sent["demo_code"]}).status_code == 400  # name needed


def test_reminders_follow_the_shops_limits_and_are_not_repeated(client, monkeypatch):
    first = client.get("/reminders").json()
    assert first["remind_amount"] == 2000 and first["remind_days"] == 30
    saved = client.put("/reminders/settings", json={"remind_amount": 100, "remind_days": 365, "remind_gap": 7, "remind_auto": False}).json()
    due = {p["name"] for p in saved["due"]}
    assert "Ramesh Kumar" in due and all(p["balance"] >= 100 for p in saved["due"])
    sent = client.post("/reminders/send", json={}).json()["results"]
    ramesh_sent = next(r for r in sent if r["name"] == "Ramesh Kumar")
    assert ramesh_sent["sent"] is False and ramesh_sent["link"].startswith("sms:+")  # no API: a link
    assert "Ramesh Kumar" not in {p["name"] for p in client.get("/reminders").json()["due"]}  # not again for 7 days
    alerts = client.get("/dashboard").json()["alerts"]
    assert any(a["type"] == "high_credit" and a["amount"] >= 100 for a in alerts)  # the dashboard uses the same limit


def test_workers_can_send_customers_their_messages(client, anonymous):
    worker_headers = worker_login(anonymous, client)
    assert "send_message" in WORKER_ACTIONS
    person = ramesh(client)
    sent = client.post(f"/customers/{person['id']}/message", json={"kind": "statement"}, headers=worker_headers)
    assert sent.status_code == 200 and sent.json()["text"]
    assert client.post(f"/customers/{person['id']}/message", json={"kind": "discount", "amount": 5},
                       headers=worker_headers).status_code == 403  # discounts stay the owner's
    assert client.get("/customer-orders", headers=worker_headers).status_code == 200  # online orders: workers too
    assert client.get("/reminders", headers=worker_headers).status_code == 403
