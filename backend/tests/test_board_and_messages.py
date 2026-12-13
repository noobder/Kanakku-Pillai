"""Shop details, WhatsApp messages, discounts, the planning board, and the new voice actions."""

import pytest
from fastapi.testclient import TestClient

from app.live import setup_message, to_intent
from app.main import app
from app.parser import parse_command
from app.parser.base import ShopContext
from app.routers import shop


@pytest.fixture()
def anonymous(session):
    with TestClient(app) as c:
        yield c


def worker_headers(anonymous, client):
    made = anonymous.post("/auth/register", json={"name": "Wim", "username": "wim", "password": "secret123", "as_worker": True}).json()
    client.post(f"/users/{made['user']['id']}/employee")
    token = anonymous.post("/auth/login", json={"username": "wim", "password": "secret123"}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


def ramesh(client):
    return next(c for c in client.get("/customers").json() if c["name"] == "Ramesh Kumar")


def test_owner_details_are_saved_and_go_into_every_message(client, monkeypatch):
    monkeypatch.delenv("WHATSAPP_TOKEN", raising=False)
    saved = client.put("/shop", json={"shop_name": "Lakshmi Stores", "owner_name": "Akash", "owner_phone": "98765 43210"}).json()
    assert saved == {"shop_name": "Lakshmi Stores", "owner_name": "Akash", "owner_phone": "919876543210", "bot_name": "", "auto_bill": True,
                     "whatsapp_auto": False}
    assert client.put("/shop", json={"owner_phone": "12ab"}).status_code == 400

    sent = client.post(f"/customers/{ramesh(client)['id']}/message", json={"kind": "balance"}).json()
    assert sent["sent"] is False and sent["problem"] is None  # not set up: the owner taps Send in WhatsApp
    assert "₹1,250" in sent["text"] and "Lakshmi Stores" in sent["text"] and "+919876543210" in sent["text"]
    assert sent["whatsapp_url"].startswith(f"https://wa.me/{ramesh(client)['phone']}?text=")


def test_with_the_cloud_api_set_up_the_message_is_sent_by_itself(client, monkeypatch):
    monkeypatch.setenv("WHATSAPP_TOKEN", "token")
    monkeypatch.setenv("WHATSAPP_PHONE_ID", "123")
    calls = []
    monkeypatch.setattr(shop, "send_whatsapp", lambda phone, text, name, amount: calls.append((phone, name, amount)))
    sent = client.post(f"/customers/{ramesh(client)['id']}/message", json={"kind": "balance"}).json()
    assert sent["sent"] is True and calls == [(ramesh(client)["phone"], "Ramesh Kumar", "₹1,250")]
    assert client.get("/shop").json()["whatsapp_auto"] is True


def test_a_discount_lowers_the_balance_but_is_not_money_collected(client):
    customer = ramesh(client)
    before = client.get("/summary/today").json()["payments_collected"]
    made = client.post("/transactions", json={"customer_id": customer["id"], "type": "payment", "mode": "discount", "amount": 250})
    assert made.status_code == 201 and made.json()["customer"]["balance"] == 1000
    today = client.get("/summary/today").json()
    assert today["payments_collected"] == before and today["discounts_given"] == 250
    too_big = client.post("/transactions", json={"customer_id": customer["id"], "type": "payment", "mode": "discount", "amount": 5000})
    assert too_big.status_code == 400
    assert client.post("/transactions", json={"customer_id": customer["id"], "type": "udhaar", "mode": "discount", "amount": 5}).status_code == 422
    told = client.post(f"/customers/{customer['id']}/message", json={"kind": "discount", "amount": 250}).json()
    assert "₹250" in told["text"] and "₹1,000" in told["text"]


def test_workers_cannot_give_discounts_or_see_the_board(anonymous, client):
    headers = worker_headers(anonymous, client)
    customer = ramesh(client)
    assert anonymous.post("/transactions", json={"customer_id": customer["id"], "type": "payment", "mode": "discount", "amount": 10}, headers=headers).status_code == 403
    assert anonymous.post(f"/customers/{customer['id']}/message", json={"kind": "discount", "amount": 10}, headers=headers).status_code == 403
    assert anonymous.post(f"/customers/{customer['id']}/message", json={"kind": "balance"}, headers=headers).status_code == 200
    for method, path in [("get", "/analysis"), ("get", "/pins"), ("post", "/pins"), ("get", "/news"), ("put", "/shop")]:
        assert anonymous.request(method, path, headers=headers, json={"kind": "text", "text": "x"}).status_code == 403, path
    assert anonymous.get("/shop", headers=headers).status_code == 200


def test_analysis_covers_sales_products_and_credit(client):
    data = client.get("/analysis").json()
    assert len(data["sales_trend"]) == 30 and set(data["payment_split"]) == {"cash", "upi", "credit"}
    assert data["headline"]["sales"] == round(sum(d["total"] for d in data["sales_trend"]), 2)
    assert data["top_credit"][0]["balance"] >= data["top_credit"][-1]["balance"]
    assert len(data["credit_flow"]) == 6 and data["top_products"]


def test_pins_are_added_moved_and_taken_down(client):
    chart = client.post("/pins", json={"kind": "chart", "ref": "top_products"})
    assert chart.status_code == 201
    again = client.post("/pins", json={"kind": "chart", "ref": "top_products"}).json()
    assert again["id"] == chart.json()["id"]  # one copy of each chart
    assert client.post("/pins", json={"kind": "chart", "ref": "nonsense"}).status_code == 400
    note = client.post("/notes", json={"text": "Milk man did not come"}).json()
    pinned = client.post("/pins", json={"kind": "note", "ref": str(note["id"])}).json()
    assert pinned["body"]["text"] == "Milk man did not come"
    moved = client.patch(f"/pins/{pinned['id']}", json={"x": 50, "y": 400, "color": "green"}).json()
    assert (moved["x"], moved["y"], moved["color"]) == (50, 400, "green")
    assert client.patch(f"/pins/{pinned['id']}", json={"x": 500}).status_code == 422
    assert client.delete(f"/pins/{pinned['id']}").status_code == 204
    assert [p["ref"] for p in client.get("/pins").json()] == ["top_products"]


def test_new_voice_actions_are_understood(context):
    said = parse_command("give Ramesh 100 rupees discount and send him a message", context)
    assert (said.type, said.customer, said.amount, said.notify) == ("give_discount", "Ramesh Kumar", 100, True)
    assert parse_command("send reminder to Ramesh", context).type == "send_message"
    assert (parse_command("pin the slow products", context).chart) == "slow_products"
    assert parse_command("show me the notes", context).page == "notes"
    assert parse_command("open the planning board", context).page == "board"
    spoken = to_intent({"type": "give_discount", "customer": "Ramesh", "amount": 50, "notify": True}, context)
    assert (spoken.customer_id is not None, spoken.notify) == (True, True)
    assert to_intent({"type": "pin", "chart": "credit_flow"}, context).chart == "credit_flow"
    assert to_intent({"type": "open_page", "page": "board"}, context).page == "board"


def test_the_ai_is_told_to_keep_personal_details_off_the_air():
    rules = setup_message(ShopContext([], []), "en-IN")["setup"]["systemInstruction"]["parts"][0]["text"]
    assert "never say a phone number" in rules and "send_message" in rules and "board" in rules


def test_a_salesperson_is_added_by_command_with_the_products_they_supply(context):
    said = parse_command("add salesperson Ramesh Kumar, 98765 43210, for Maggi and Sugar", context)
    assert (said.type, said.customer, said.customer_id, said.phone) == ("add_supplier", "Ramesh Kumar", None, "9876543210")
    assert [line.item_id is not None for line in said.items] == [True, True]  # matched to the product list
    spoken = to_intent({"type": "add_supplier", "customer": "Kumar", "phone": "9876543210", "items": [{"item": "Maggi", "qty": 1}]}, context)
    assert spoken.items[0].item_id and spoken.customer_id is None


def test_a_salesperson_takes_over_the_products_ticked_for_them(client):
    items = client.get("/items").json()
    chosen = [items[0]["id"], items[1]["id"]]
    made = client.post("/suppliers", json={"name": "Kumar Agencies", "phone": "9876543210", "item_ids": chosen})
    assert made.status_code == 201 and sorted(made.json()["item_ids"]) == sorted(chosen)
    assert {i["id"]: i["distributor_id"] for i in client.get("/items").json()}[chosen[0]] == made.json()["id"]
    assert client.post("/suppliers", json={"name": "Nobody", "item_ids": [99999]}).status_code == 404
