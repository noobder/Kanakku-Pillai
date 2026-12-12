"""Salespeople, restock orders and the practice call (Gemini replaced by a stand-in)."""

from urllib.parse import unquote

import pytest

from test_live import KEY, FakeGemini, next_json, opened  # the same stand-in server


def item(client, name):
    return next(i for i in client.get("/items").json() if i["name"] == name)


def open_orders(client):
    """Orders still on their way: the demo shop's received ones are history."""
    return [p for p in client.get("/purchases").json() if p["status"] != "received"]


def drafts(client):
    client.post("/purchases/check-stock")
    return open_orders(client)


def sugar_order(client):
    """Agarwal Traders' draft (Parle-G and Sugar are low)."""
    return next(p for p in drafts(client) if p["supplier"]["name"] == "Agarwal Traders")


def priced(order, parle=9, sugar=40):
    rates = {"Parle-G": parle, "Sugar": sugar}
    return [{**{k: line[k] for k in ("item_id", "qty", "unit")}, "rate": rates[line["name"]]} for line in order["lines"]]


def patch(client, order, **body):
    return client.patch(f"/purchases/{order['id']}", json=body)


def test_low_stock_makes_one_draft_per_salesperson_without_duplicates(client):
    orders = drafts(client)
    assert {p["supplier"]["name"]: sorted(l["name"] for l in p["lines"]) for p in orders} == {
        "Agarwal Traders": ["Parle-G", "Sugar"], "Mahalaxmi Agency": ["Amul Milk"]}
    assert all(p["status"] == "draft" and p["source"] == "auto" for p in orders)
    assert client.post("/purchases/check-stock").json() == {"added": 0}


def test_a_sale_that_runs_a_product_low_drafts_an_order_by_itself(client):
    rice = item(client, "Rice")
    assert open_orders(client) == []
    client.post("/sales", json={"item_id": rice["id"], "qty": 100})
    names = [l["name"] for p in open_orders(client) for l in p["lines"]]
    assert names == ["Rice"]


def test_whole_flow_rates_approve_confirm_receive_pay(client):
    order = sugar_order(client)
    assert "rate and availability" in unquote(order["ask_rates_url"]) and order["upi_link"] is None
    assert patch(client, order, status="approved").status_code == 409  # no rates yet
    order = patch(client, order, lines=priced(order)).json()
    assert order["status"] == "rates"
    assert order["total"] == sum(l["qty"] * l["rate"] for l in order["lines"])
    assert patch(client, order, status="confirmed").status_code == 409  # the owner must approve first
    assert patch(client, order, status="approved").json()["status"] == "approved"
    # the owner changes their mind: editing needs approval again
    assert patch(client, order, lines=priced(order, sugar=41)).json()["status"] == "rates"
    patch(client, order, status="approved", pay_mode="upi")
    confirmed = patch(client, order, status="confirmed").json()
    assert "I confirm this order" in unquote(confirmed["confirm_url"]) and "UPI now" in unquote(confirmed["confirm_url"])
    assert patch(client, order, lines=priced(order)).status_code == 409  # locked once confirmed

    before = item(client, "Sugar")["qty"]
    sugar_qty = next(l["qty"] for l in confirmed["lines"] if l["name"] == "Sugar")
    assert patch(client, order, status="received").json()["status"] == "received"
    assert item(client, "Sugar")["qty"] == before + sugar_qty
    assert patch(client, order, status="received").status_code == 409
    assert item(client, "Sugar")["qty"] == before + sugar_qty  # added once

    alerts = client.get("/dashboard").json()["alerts"]
    assert any(a["type"] == "supplier_due" and a["name"] == "Agarwal Traders" for a in alerts)
    assert patch(client, order, paid=True).json()["paid"] is True
    assert not any(a["type"] == "supplier_due" and a["name"] == "Agarwal Traders" for a in client.get("/dashboard").json()["alerts"])
    assert client.get("/activity").json()[0]["action"] == "supplier_paid"


def test_salespeople_have_their_own_numbers_and_upi(client):
    made = client.post("/suppliers", json={"name": "Choco Agency", "phone": "98765 43210", "upi_id": "choco@okaxis"})
    assert made.status_code == 201 and made.json()["phone"] == "919876543210"
    client.patch(f"/items/{item(client, 'Maggi')['id']}", json={"distributor": "Choco Agency"})
    listed = next(s for s in client.get("/suppliers").json() if s["name"] == "Choco Agency")
    assert listed["items"] == ["Maggi"]
    order = client.post("/purchases", json={"supplier_id": listed["id"], "lines": [
        {"item_id": item(client, "Maggi")["id"], "qty": 2, "unit": "case", "rate": 500}]}).json()
    assert order["upi_link"] == "upi://pay?pa=choco%40okaxis&pn=Choco%20Agency&am=1000.00&cu=INR&tn=Order%20" + str(order["id"])


@pytest.mark.parametrize("body,status", [
    ({"name": "X", "phone": "123"}, 400), ({"name": "X", "upi_id": "not-an-id"}, 400),
    ({"name": "X", "upi_id": "a@b&am=9999"}, 400), ({"name": "agarwal traders"}, 409),
])
def test_bad_salesperson_details(client, body, status):
    assert client.post("/suppliers", json=body).status_code == status


# ------------------------------------------------------------------ practice call

@pytest.fixture()
def gemini(monkeypatch):
    made = []

    def start():
        fake = FakeGemini()
        made.append(fake)
        monkeypatch.setenv("GEMINI_LIVE_URL", fake.url)
        return fake

    yield start
    for fake in made:
        fake.close()


def call(socket, client, order, purpose="rates"):
    socket.send_json({"type": "start", "key": KEY, "language": "ta-IN", "token": client.token,
                      "call": {"purchase_id": order["id"], "purpose": purpose}})
    assert next_json(socket, "ready")


def test_the_assistant_introduces_itself_and_only_suggests_rates(client, gemini):
    order = sugar_order(client)
    fake = gemini()
    with opened(client) as socket:
        call(socket, client, order)
        setup = fake.got("setup")
        text = setup["systemInstruction"]["parts"][0]["text"]
        assert "AI assistant" in text and "Never pressure" in text and "Never promise payment" in text
        assert "Tamil" in text and "Sugar" in text and "Ramesh" not in text  # no customer data
        assert [f["name"] for f in setup["tools"][0]["functionDeclarations"]] == ["note_rate", "end_call"]
        assert "connected" in fake.got("realtimeInput")["text"]  # the assistant speaks first

        fake.call("note_rate", "c1", item="sugar", rate=41, note="by Friday")
        rate = next_json(socket, "rate")
        assert (rate["rate"], rate["note"]) == (41, "by Friday")
        assert fake.response() == {"status": "noted"}
        for bad in ({"item": "Gold", "rate": 5}, {"item": "Sugar", "rate": -1}, {"item": "Sugar", "rate": "free"}):
            fake.call("note_rate", "c2", **bad)
            assert fake.response()["status"] == "failed"
        fake.call("end_call", "c3", agreed=True, summary="Rates received")
        assert next_json(socket, "call_ended")["summary"] == "Rates received"
    after = next(p for p in client.get("/purchases").json() if p["id"] == order["id"])
    assert after["status"] == "draft" and all(l["rate"] is None for l in after["lines"])  # nothing saved by the AI


def test_a_confirmation_call_needs_an_approved_order(client, gemini):
    order = sugar_order(client)
    gemini()
    with opened(client) as socket:
        socket.send_json({"type": "start", "key": KEY, "token": client.token,
                          "call": {"purchase_id": order["id"], "purpose": "confirm"}})
        assert next_json(socket, "error")["code"] == "unavailable"
