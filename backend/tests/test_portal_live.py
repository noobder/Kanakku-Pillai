"""The customer's spoken conversation on the ordering page (Gemini Live): the cart, placing the order, choosing how to
pay and asking about orders and the account, all checked by the app and confirmed by the customer's own yes."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from tests.test_live import FakeGemini, next_json  # noqa: F401
from tests.test_phone_orders import customer, inbox, item_named, sign_in  # noqa: F401  (fixtures)


@pytest.fixture()
def gemini(monkeypatch):
    made = []

    def start():
        fake = FakeGemini()
        made.append(fake)
        monkeypatch.setenv("GEMINI_LIVE_URL", fake.url)
        return fake

    monkeypatch.setattr("app.routers.portal.server_key", lambda: "test-gemini-key-123456")
    yield start
    for fake in made:
        fake.close()


def talk(shopper, lang="en-IN"):
    socket = shopper.websocket_connect("/portal/live")
    return socket


def started(socket, shopper, language="en-IN"):
    socket.send_json({"type": "start", "language": language, "token": shopper.headers["X-Portal-Token"]})
    assert next_json(socket, "ready")


def test_without_signing_in_there_is_no_conversation(client):
    with TestClient(app).websocket_connect("/portal/live") as socket:
        socket.send_json({"type": "start", "token": "wrong"})
        assert socket.receive()["type"] == "websocket.close"


def test_the_customer_orders_by_talking_and_says_yes(client, inbox, gemini):
    shopper = sign_in(inbox)
    maggi = item_named(client, "Maggi")
    fake = gemini()
    with talk(shopper) as socket:
        started(socket, shopper, "hi-IN")
        setup = fake.got("setup")
        prompt = setup["systemInstruction"]["parts"][0]["text"]
        assert "Kavya" in prompt and "Hindi" in prompt and "Maggi" in prompt and "chini" in prompt
        assert {f["name"] for f in setup["tools"][0]["functionDeclarations"]} >= {"set_cart", "place_order", "choose_payment", "confirm_action"}
        assert "Greet" in fake.got("realtimeInput")["text"]  # it speaks first

        # the cart, priced and checked against the stock by the app
        fake.call("set_cart", "c1", items=[{"item": "maggi", "qty": 2}, {"item": "chini", "qty": 0.5}, {"item": "Pizza", "qty": 1}])
        cart = next_json(socket, "cart")
        assert {(l["name"], l["qty"]) for l in cart["cart"]} == {("Maggi", 2), ("Sugar", 0.5)}
        answer = fake.response()
        assert answer["total_rupees"] == cart["total"] and any("Pizza" in p for p in answer["problems"])

        # placing it needs the customer's yes
        fake.call("place_order", "c2", pickup=True)
        card = next_json(socket, "card")
        assert "Maggi 2" in card["text"] and fake.response()["status"] == "needs_confirmation"
        fake.call("confirm_action", "c3")
        assert fake.response()["status"] == "not_confirmed"  # nothing heard yet
        fake.says("haan, bhej do")
        fake.call("confirm_action", "c4")
        done = next_json(socket, "done")
        assert done["ok"] and done["kind"] == "place" and done["cart_cleared"]
        assert fake.response()["status"] == "done"
        order = done["order"]
        assert order["status"] == "new" and order["customer_id"] == shopper.customer_id
        assert f"#{order['id']}" in inbox[-1][1] and "मिल गया" in inbox[-1][1]  # the SMS, in the language they spoke

        # the shop accepts; the customer puts it on their account by voice
        client.post(f"/customer-orders/{order['id']}/accept")
        fake.call("my_orders", "c5")
        assert fake.response()["orders"][0]["status"] == "accepted"
        fake.call("choose_payment", "c6", order_no=order["id"], mode="credit")
        assert "account" in next_json(socket, "card")["text"]
        fake.response()
        fake.says("yes")
        fake.call("confirm_action", "c7")
        assert next_json(socket, "done")["ok"]
        assert fake.response()["status"] == "done"
        assert customer(client, shopper.customer_id)["balance"] == order["total"]
        assert item_named(client, "Maggi")["qty"] == maggi["qty"] - 2
        fake.call("my_account", "c8")
        assert fake.response()["owes_rupees"] == order["total"]


def test_upi_opens_the_pin_screen_and_a_tapped_yes_works_too(client, inbox, gemini):
    shopper = sign_in(inbox)
    fake = gemini()
    with talk(shopper) as socket:
        started(socket, shopper)
        fake.call("set_cart", "c1", items=[{"item": "Sugar", "qty": 1}])
        next_json(socket, "cart")
        fake.response()
        fake.call("place_order", "c2", pickup=False)
        assert "address" in fake.response()["message"]  # delivery needs an address first
        fake.call("place_order", "c3", pickup=True)
        next_json(socket, "card")
        fake.response()
        socket.send_json({"type": "tap", "yes": True})  # tapped Yes on the card
        order = next_json(socket, "done")["order"]
        assert "tapped Yes" in fake.got("realtimeInput")["text"]
        client.post(f"/customer-orders/{order['id']}/accept")
        fake.call("choose_payment", "c4", order_no=order["id"], mode="upi")
        assert next_json(socket, "upi")["order"] == order["id"]  # the PIN is typed on the screen, never said
        assert fake.response()["status"] == "on_screen"
        fake.call("cancel_order", "c5", order_no=order["id"])
        next_json(socket, "card")
        fake.response()
        fake.says("yes")
        fake.call("confirm_action", "c6")
        assert not next_json(socket, "done")["ok"]  # already accepted: too late to cancel
