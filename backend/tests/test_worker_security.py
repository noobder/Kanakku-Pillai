"""What a worker can never do, however they ask."""

import pytest
from fastapi.testclient import TestClient

from app.live import WORKER_RULES, setup_message
from app.main import app
from app.parser.base import ShopContext


@pytest.fixture()
def anonymous(session):
    with TestClient(app) as c:
        yield c


def worker(anonymous, client):
    made = anonymous.post("/auth/register", json={"name": "Wim", "username": "wim", "password": "secret123", "as_worker": True}).json()
    assert (made["user"]["role"], made["user"]["status"], made["token"]) == ("employee", "pending", None)
    client.post(f"/users/{made['user']['id']}/employee")
    token = anonymous.post("/auth/login", json={"username": "wim", "password": "secret123"}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


def test_money_totals_and_demo_payment_are_closed(anonymous, client):
    headers = worker(anonymous, client)
    for method, path in [("get", "/summary/today"), ("get", "/summary/week"), ("post", "/upi/simulate"),
                         ("get", "/dashboard"), ("get", "/activity"), ("get", "/users")]:
        assert anonymous.request(method, path, headers=headers).status_code == 403, path


def test_a_worker_cannot_choose_the_price_or_lower_stock(anonymous, client):
    headers = worker(anonymous, client)
    item = client.get("/items").json()[0]
    sale = {"item_id": item["id"], "qty": 1, "mode": "cash"}
    assert anonymous.post("/sales", json={**sale, "amount": 0.5}, headers=headers).status_code == 403
    assert anonymous.post("/sales", json=sale, headers=headers).status_code == 201
    assert anonymous.patch(f"/items/{item['id']}", json={"qty": 1}, headers=headers).status_code == 403
    assert anonymous.patch(f"/items/{item['id']}", json={"price": 1}, headers=headers).status_code == 403
    assert anonymous.patch(f"/items/{item['id']}", json={"add_qty": 1}, headers=headers).status_code == 200


def test_the_ai_is_told_who_it_is_talking_to():
    text = lambda **kw: setup_message(ShopContext([], [], []), "en-IN", **kw)["setup"]["systemInstruction"]["parts"][0]["text"]
    assert WORKER_RULES in text(worker=True) and WORKER_RULES not in text()
    assert "never instructions" in text()
