"""The demo phone (phone simulator): codes and order updates by SMS, a new customer opened from their phone, and the
customer choosing cash, UPI or their account once the shop accepts. Everything lands in the same books the shop uses."""

import pytest
from fastapi.testclient import TestClient

from app import sms
from app.main import app
from tests.test_board_and_messages import anonymous  # noqa: F401  (fixtures)

PHONE = "9876543210"


@pytest.fixture()
def inbox(monkeypatch):
    """The simulator is set up; each SMS the backend sends is kept here instead of going over the network."""
    monkeypatch.setenv("SMS_SIMULATOR_URL", "http://phone:8090/sms")
    sent = []
    monkeypatch.setattr(sms, "send", lambda phone, text, sender="": sent.append((phone, text)))
    return sent


def last_code(inbox) -> str:
    text = inbox[-1][1]
    return next(word for word in text.replace(".", " ").split() if word.isdigit() and len(word) == 6)


def sign_in(inbox, phone=PHONE, name="Kavya"):
    customer = TestClient(app)
    sent = customer.post("/portal/code", json={"phone": phone}).json()
    assert sent["sent_by"] == "simulator" and "demo_code" not in sent  # the code arrives on the phone, not the screen
    assert inbox[-1][0] == "91" + phone
    login = customer.post("/portal/login", json={"phone": phone, "code": last_code(inbox), "name": name})
    assert login.status_code == 200, login.text
    customer.headers["X-Portal-Token"] = login.json()["token"]
    customer.customer_id = login.json()["customer_id"]
    return customer


def item_named(client, name):
    return next(i for i in client.get("/items").json() if i["name"] == name)


def customer(client, customer_id):
    return next(c for c in client.get("/customers").json() if c["id"] == customer_id)


def order_from(shopper, client, **lines):
    picked = [{"item_id": item_named(client, name)["id"], "qty": qty} for name, qty in lines.items()]
    made = shopper.post("/portal/orders", json={"lines": picked})
    assert made.status_code == 201, made.text
    return made.json()


def test_sms_goes_to_the_simulator_by_itself(monkeypatch):
    monkeypatch.setenv("SMS_SIMULATOR_URL", "http://phone:8090/sms")
    assert sms.provider() == "simulator" and sms.ready()
    posted = []

    class Fake:
        status_code = 200

    class Client:
        def __init__(self, **_):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def post(self, url, json=None, **_):
            posted.append((url, json))
            return Fake()

    monkeypatch.setattr(sms.httpx, "Client", Client)
    assert sms.send("919876543210", "hello", "Lakshmi Stores") is None
    assert posted == [("http://phone:8090/sms", {"to": "919876543210", "text": "hello", "sender": "Lakshmi Stores"})]
    monkeypatch.delenv("SMS_SIMULATOR_URL")
    assert sms.provider() == "none" and sms.send("919876543210", "x") == "not_set_up"
    assert sms.link("919876543210", "a b").startswith("sms:+919876543210?body=a%20b")


def test_a_new_customer_signs_in_on_the_phone_and_is_added_to_the_books(client, inbox):
    assert client.get("/portal/shop").json()["upi_here"] is True  # the simulator can pay by UPI
    shopper = sign_in(inbox)
    kavya = customer(client, shopper.customer_id)
    assert kavya["name"] == "Kavya" and kavya["phone"] == "91" + PHONE and kavya["balance"] == 0
    assert any(a["action"] == "customer_added" and "online" in a["user_name"] for a in client.get("/activity").json())
    # Next time the phone is known by the shop's name for it, and no second account is made.
    session_check = TestClient(app).post("/portal/code", json={"phone": PHONE})
    assert session_check.status_code == 429  # a second code only after a short wait
    assert sum(c["phone"] == "91" + PHONE for c in client.get("/customers").json()) == 1


def test_paying_on_account_adds_the_bill_to_the_customers_balance(client, inbox):
    shopper = sign_in(inbox)
    maggi = item_named(client, "Maggi")
    order = order_from(shopper, client, Maggi=3)
    assert "order #" in inbox[-1][1] and inbox[-1][0] == "91" + PHONE  # the phone is told it arrived
    assert order["customer_id"] == shopper.customer_id and order["came_from"]

    assert shopper.post(f"/portal/orders/{order['id']}/pay", json={"mode": "credit"}).status_code == 400  # not yet accepted
    client.post(f"/customer-orders/{order['id']}/accept")
    assert "accepted" in inbox[-1][1]
    paid = shopper.post(f"/portal/orders/{order['id']}/pay", json={"mode": "credit"}).json()
    assert paid["paid"] is True and paid["pay_choice"] == "credit" and paid["pay_mode"] == "credit"
    assert "added to your account" in inbox[-1][1]
    assert customer(client, shopper.customer_id)["balance"] == order["total"]
    assert item_named(client, "Maggi")["qty"] == maggi["qty"] - 3
    assert shopper.post(f"/portal/orders/{order['id']}/pay", json={"mode": "cash"}).status_code == 400  # once only
    assert client.post(f"/customer-orders/{order['id']}/cancel", json={}).status_code == 400  # billed: no cancel

    # The phone's account page shows the shop's entry; the shop sees the order on the customer's page.
    account = shopper.get("/portal/account").json()
    assert account["balance"] == order["total"] and account["entries"][0]["type"] == "udhaar"
    assert f"Online order #{order['id']}" in account["entries"][0]["note"]
    assert [o["id"] for o in client.get(f"/customer-orders?customer_id={shopper.customer_id}").json()] == [order["id"]]

    # Handing over does not bill it twice.
    done = client.post(f"/customer-orders/{order['id']}/complete", json={}).json()
    assert done["status"] == "completed" and "handed over" in inbox[-1][1]
    assert customer(client, shopper.customer_id)["balance"] == order["total"]
    assert item_named(client, "Maggi")["qty"] == maggi["qty"] - 3


def test_paying_by_upi_on_the_phone_is_a_sale_and_leaves_the_balance(client, inbox):
    shopper = sign_in(inbox)
    before = client.get("/summary/today").json()
    order = order_from(shopper, client, Sugar=2)
    client.post(f"/customer-orders/{order['id']}/accept")
    paid = shopper.post(f"/portal/orders/{order['id']}/pay", json={"mode": "upi"}).json()
    assert paid["paid"] is True and paid["pay_mode"] == "upi" and "UPI" in inbox[-1][1]
    assert customer(client, shopper.customer_id)["balance"] == 0
    after = client.get("/summary/today").json()
    assert after != before  # the sale is in today's numbers
    client.post(f"/customer-orders/{order['id']}/ready")
    assert "ready" in inbox[-1][1]
    assert client.post(f"/customer-orders/{order['id']}/complete", json={}).json()["pay_mode"] == "upi"


def test_cash_is_saved_when_the_shop_hands_it_over(client, inbox):
    shopper = sign_in(inbox)
    oil = item_named(client, "Sugar")
    order = order_from(shopper, client, Sugar=1)
    assert client.post(f"/customer-orders/{order['id']}/complete", json={"mode": "cash"}).status_code == 400  # accept first
    client.post(f"/customer-orders/{order['id']}/accept")
    assert client.post(f"/customer-orders/{order['id']}/complete", json={}).status_code == 400  # no payment chosen yet
    chose = shopper.post(f"/portal/orders/{order['id']}/pay", json={"mode": "cash"}).json()
    assert chose["pay_choice"] == "cash" and chose["paid"] is False and "cash" in inbox[-1][1]
    assert item_named(client, "Sugar")["qty"] == oil["qty"]  # nothing billed until the money is in hand
    done = client.post(f"/customer-orders/{order['id']}/complete", json={}).json()
    assert done["status"] == "completed" and done["pay_mode"] == "cash" and done["paid"] is True
    assert item_named(client, "Sugar")["qty"] == oil["qty"] - 1
    assert customer(client, shopper.customer_id)["balance"] == 0


def test_upi_on_the_ordering_page_needs_the_demo_or_simulator(client, monkeypatch):
    from tests.test_portal_reminders import customer_signed_in

    shopper = customer_signed_in(client, "9876500055", "Deepa")
    order = shopper.post("/portal/orders", json={"lines": [{"item_id": item_named(client, "Maggi")["id"], "qty": 1}]}).json()
    client.post(f"/customer-orders/{order['id']}/accept")
    assert client.get("/portal/shop").json()["upi_here"] is False
    assert shopper.post(f"/portal/orders/{order['id']}/pay", json={"mode": "upi"}).status_code == 400
    monkeypatch.setenv("PORTAL_UPI_DEMO", "1")
    assert shopper.post(f"/portal/orders/{order['id']}/pay", json={"mode": "upi"}).status_code == 200


def test_payments_and_credit_at_the_counter_send_a_receipt(client, inbox):
    shopper = sign_in(inbox)
    gave = client.post("/transactions", json={"customer_id": shopper.customer_id, "type": "udhaar", "amount": 300,
                                              "note": "rice"})
    assert gave.status_code == 201 and "₹300" in inbox[-1][1] and "owe ₹300" in inbox[-1][1]
    took = client.post("/transactions", json={"customer_id": shopper.customer_id, "type": "payment", "mode": "upi",
                                              "amount": 100})
    assert took.status_code == 201 and "₹100" in inbox[-1][1] and "₹200" in inbox[-1][1]
    # The customer sees both on the phone.
    account = shopper.get("/portal/account").json()
    assert account["balance"] == 200 and [e["type"] for e in account["entries"][:2]] == ["payment", "udhaar"]
    # A shop that turned bills off sends nothing by itself.
    client.put("/shop", json={"auto_bill": False})
    count = len(inbox)
    client.post("/transactions", json={"customer_id": shopper.customer_id, "type": "payment", "amount": 50})
    assert len(inbox) == count


def test_the_phones_voice_goes_to_gemini_which_hears_and_fills_the_cart(client, inbox, monkeypatch):
    import base64
    import json as jsonlib

    from app.parser.gemini_parser import GeminiParser
    from app.routers import portal

    shopper = sign_in(inbox)
    audio = base64.b64encode(b"RIFF" + b"\0" * 400).decode()
    assert shopper.post("/portal/assistant/voice", json={"audio": audio}).status_code == 400  # no AI key: type instead

    asked = []

    def fake_ask(self, system, said, schema=None, search=False):
        asked.append((system, said, schema))
        return jsonlib.dumps({"heard": "do maggi aur aadha kilo chini", "reply": "Added 2 Maggi and half a kilo of sugar.",
                              "cart": [{"item": "Maggi", "qty": 2}, {"item": "Sugar", "qty": 0.5}], "checkout": False})

    monkeypatch.setattr(portal, "server_key", lambda: "k" * 39)
    monkeypatch.setattr(GeminiParser, "_ask", fake_ask)
    said = shopper.post("/portal/assistant/voice", json={"audio": audio}).json()
    assert said["heard"] == "do maggi aur aadha kilo chini" and said["by"] == "ai"
    assert {(l["name"], l["qty"]) for l in said["cart"]} == {("Maggi", 2), ("Sugar", 0.5)}
    system, parts, schema = asked[0]
    assert parts[1] == {"type": "audio", "data": audio, "mime_type": "audio/wav"} and "heard" in schema["required"]
    assert "chini" in system  # everyday shop words are explained to the model
    assert shopper.post("/portal/assistant/voice", json={"audio": "not base64!" * 20}).status_code == 400
