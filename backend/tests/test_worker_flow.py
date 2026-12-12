"""A worker's whole day: sign up, approval, counter work, and everything owner-only staying closed."""

import pytest

from tests.test_board_and_messages import anonymous  # noqa: F401  (fixture)
from tests.test_board_and_messages import worker_headers as sign_up_worker
from tests.test_live import KEY, TOKEN, gemini, next_json, opened  # noqa: F401  (fixtures)



@pytest.fixture()
def worker_headers(anonymous, client):
    return sign_up_worker(anonymous, client)


@pytest.mark.parametrize("method,path,body", [
    ("get", "/views/sales_by_month", None), ("get", "/views/workers", None), ("get", "/views/worker?worker=Wim", None),
    ("post", "/screen", {"question": "monthly sales"}), ("get", "/pins", None),
    ("post", "/pins", {"kind": "view", "ref": "sales_by_day"}), ("delete", "/pins/1", None),
    ("get", "/analysis", None), ("get", "/news", None), ("get", "/activity", None), ("get", "/summary/today", None),
    ("get", "/summary/week", None), ("post", "/upi/simulate", {"amount": 10}), ("put", "/shop", {"name": "X"}),
    ("post", "/items/import", {}),
])
def test_owner_only_doors_are_closed_to_a_worker(client, worker_headers, method, path, body):
    kwargs = {"json": body} if body is not None else {}
    assert getattr(client, method)(path, headers=worker_headers, **kwargs).status_code == 403, path


def test_a_worker_signs_up_waits_works_and_is_seen_by_the_owner(anonymous, client):
    made = anonymous.post("/auth/register", json={"name": "Ravi", "username": "ravi", "password": "secret123",
                                                  "as_worker": True}).json()
    waiting = anonymous.post("/auth/login", json={"username": "ravi", "password": "secret123"})
    assert waiting.status_code in (401, 403)  # not before the master says yes
    assert client.post(f"/users/{made['user']['id']}/employee").json()["role"] == "employee"
    token = anonymous.post("/auth/login", json={"username": "ravi", "password": "secret123"}).json()["token"]
    ravi = {"Authorization": f"Bearer {token}"}
    assert client.get("/auth/me", headers=ravi).json()["role"] == "employee"

    # counter work
    ramesh = next(c for c in client.get("/customers", headers=ravi).json() if c["name"] == "Ramesh Kumar")
    assert client.post("/transactions", headers=ravi, json={"customer_id": ramesh["id"], "type": "udhaar",
                                                             "amount": 100}).status_code == 201
    maggi = next(i for i in client.get("/items", headers=ravi).json() if i["name"] == "Maggi")
    assert client.post("/bills", headers=ravi, json={"lines": [{"item_id": maggi["id"], "qty": 2, "unit": "packet"}],
                                                     "mode": "cash"}).status_code == 201
    assert client.post("/notes", headers=ravi, json={"text": "Milk did not come"}).status_code == 201
    # but no discounts or prices of their own
    assert client.post("/transactions", headers=ravi, json={"customer_id": ramesh["id"], "type": "payment",
                                                             "mode": "discount", "amount": 50}).status_code == 403
    assert client.post("/sales", headers=ravi, json={"item_id": maggi["id"], "qty": 1, "amount": 1}).status_code == 403
    # the wake word listens for workers too (a too-short sound is refused as such, not as forbidden)
    assert client.post("/wake", headers={**ravi, "content-type": "application/octet-stream"},
                       content=b"\0\0" * 100).status_code in (400, 503)

    # the owner sees what Ravi did
    team = client.get("/views/workers").json()
    row = next(r for r in team["rows"] if r["name"] == "Ravi")
    assert row["role"] == "employee" and row["entries"] >= 2
    assert client.get("/views/worker", params={"worker": "Ravi"}).json()["subject"] == "Ravi"
    assert any(n["text"] == "Milk did not come" for n in client.get("/notes").json())
    assert any(a["user_name"] == "Ravi" for a in client.get("/activity").json())

    # blocked: the next request is turned away
    client.post(f"/users/{made['user']['id']}/disable")
    assert client.get("/customers", headers=ravi).status_code == 401


def test_the_live_ai_will_not_show_or_pin_for_a_worker(anonymous, client, worker_headers, gemini):
    fake = gemini()
    TOKEN[0] = worker_headers["Authorization"].split()[1]
    with opened(client) as socket:
        socket.send_json({"type": "start", "key": KEY, "language": "en-IN", "token": TOKEN[0]})
        assert next_json(socket, "ready")
        assert "talking with a worker" in str(fake.got("setup"))
        fake.call("show_on_screen", "s1", request="monthly sales", view="sales_by_month")
        assert fake.response()["status"] == "not_possible"
        fake.call("shop_action", "p1", type="pin", chart="screen")
        assert fake.response()["status"] == "not_possible"
        fake.call("shop_action", "p2", type="open_page", page="board")
        assert fake.response()["status"] == "not_possible"
        fake.call("report", "r1", from_date="2026-12-01", to_date="2026-12-11")
        assert "error" in fake.response()
