"""Accounts, master approval, the dashboard, products and list upload."""

import io

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy import text
from sqlalchemy.exc import DatabaseError, IntegrityError

from app.db import create_tables, engine, migrate
from app.main import app


@pytest.fixture()
def anonymous(session):
    with TestClient(app) as c:
        yield c


def register(c, username="asha", password="secret123", **extra):
    return c.post("/auth/register", json={"name": username.title(), "username": username, "password": password, **extra})


def login(c, username="asha", password="secret123"):
    return c.post("/auth/login", json={"username": username, "password": password})


def auth(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize("method,path", [
    ("get", "/customers"), ("get", "/items"), ("get", "/orders"), ("get", "/summary/today"), ("get", "/dashboard"),
    ("get", "/export/customers.xlsx"), ("post", "/parse"), ("post", "/transactions"), ("post", "/sales"),
    ("post", "/upi/simulate"), ("post", "/items"), ("patch", "/items/1"), ("post", "/reset"), ("get", "/users"),
    ("get", "/activity"), ("get", "/shop-words"), ("post", "/gemini/check"), ("get", "/items-template.xlsx"),
])
def test_nothing_about_the_shop_is_open_without_signing_in(anonymous, method, path):
    response = getattr(anonymous, method)(path, **({"json": {}} if method != "get" else {}))
    assert response.status_code == 401


def test_first_account_is_master_and_later_ones_wait(anonymous):
    assert anonymous.get("/auth/status").json()["needs_setup"] is True
    master = register(anonymous).json()
    assert (master["user"]["role"], master["user"]["status"]) == ("master", "active")
    assert master["token"]

    second = register(anonymous, "ravi").json()
    assert (second["user"]["role"], second["user"]["status"], second["token"]) == ("admin", "pending", None)
    refused = login(anonymous, "ravi")
    assert refused.status_code == 403 and "approve" in refused.json()["detail"]

    headers = auth(master["token"])
    alerts = anonymous.get("/dashboard", headers=headers).json()["alerts"]
    assert {"level": "high", "type": "approvals", "count": 1} in alerts

    anonymous.post(f"/users/{second['user']['id']}/approve", headers=headers)
    ravi = login(anonymous, "ravi").json()
    assert anonymous.get("/customers", headers=auth(ravi["token"])).status_code == 200
    # an approved admin still cannot approve others or read the activity log
    for path in ("/users", "/activity"):
        assert anonymous.get(path, headers=auth(ravi["token"])).status_code == 403
    assert anonymous.post("/users/1/disable", headers=auth(ravi["token"])).status_code == 403

    anonymous.post(f"/users/{second['user']['id']}/disable", headers=headers)
    assert anonymous.get("/customers", headers=auth(ravi["token"])).status_code == 401
    assert anonymous.post(f"/users/{master['user']['id']}/disable", headers=headers).status_code == 400


def test_passwords_are_hashed_and_guessing_is_slowed(anonymous):
    register(anonymous)
    with engine.connect() as connection:
        stored = connection.execute(text("select password_hash from users")).scalar()
        tokens = connection.execute(text("select token_hash from auth_sessions")).scalar()
    assert "secret123" not in stored and len(tokens) == 64
    codes = [login(anonymous, password="nope123").status_code for _ in range(7)]
    assert codes == [401] * 5 + [429] * 2
    assert login(anonymous, "nobody", "x12345").json() == login(anonymous, "ghost", "x12345").json()


@pytest.mark.parametrize("username,password,status", [
    ("ab", "secret123", 422), ("has space", "secret123", 400), ("asha", "123", 422),
])
def test_weak_sign_ups_are_refused(anonymous, username, password, status):
    assert register(anonymous, username, password).status_code == status


def test_duplicate_username_and_logout(anonymous):
    token = register(anonymous).json()["token"]
    assert register(anonymous, "ASHA").status_code == 409
    anonymous.post("/auth/logout", headers=auth(token))
    assert anonymous.get("/auth/me", headers=auth(token)).status_code == 401


def test_activity_log_names_who_did_what_and_cannot_be_edited(client):
    client.post("/transactions", json={"customer_id": 1, "type": "udhaar", "amount": 75})
    latest = client.get("/activity").json()[0]
    assert (latest["user_name"], latest["action"], latest["detail"]["amount"]) == ("Master", "credit", 75)
    with pytest.raises((IntegrityError, DatabaseError)):
        with engine.begin() as connection:
            connection.execute(text("delete from activity"))


def test_dashboard_numbers_and_alerts(client):
    body = client.get("/dashboard").json()
    assert body["customers"] == 8 and body["products"] == 15 and len(body["week"]) == 7
    assert body["today"]["total_outstanding"] == 9685
    kinds = {(a["type"], a.get("name")) for a in body["alerts"]}
    assert ("low_stock", "Sugar") in kinds and ("high_credit", "Sunita Verma") in kinds


# ------------------------------------------------------------------ products

def item(client, name):
    return next((i for i in client.get("/items").json() if i["name"] == name), None)


def test_add_change_and_remove_a_product(client):
    created = client.post("/items", json={"name": "Dairy Milk", "price": 20, "qty": 30, "unit": "pcs",
                                          "distributor": "Choco Agency", "distributor_phone": "98765 43210"})
    assert created.status_code == 201
    assert (created.json()["unit"], created.json()["distributor_name"]) == ("piece", "Choco Agency")
    assert client.post("/parse", json={"text": "Dairy Milk kitna bacha hai"}).json()["item_id"] == created.json()["id"]

    path = f"/items/{created.json()['id']}"
    assert client.patch(path, json={"price": 22}).json()["price"] == 22
    assert client.patch(path, json={"add_qty": 12}).json()["qty"] == 42
    assert client.patch(path, json={"qty": 5}).json()["qty"] == 5
    change = client.get("/activity").json()[0]
    assert change["action"] == "product_changed" and change["detail"]["qty"] == [42, 5]

    client.patch(path, json={"active": False})
    assert item(client, "Dairy Milk") is None
    assert client.patch(path, json={"price": 1}).status_code == 404
    assert client.post("/items", json={"name": "dairy milk", "price": 25}).status_code == 201  # comes back


@pytest.mark.parametrize("body,status", [
    ({"name": "Maggi", "price": 5}, 409), ({"name": "X", "price": 0}, 422), ({"name": "X", "price": -1}, 422),
    ({"name": "X", "price": 5, "qty": -1}, 422), ({"name": "X", "price": 5, "unit": "bucket"}, 400),
    ({"name": "!!!", "price": 5}, 400),
])
def test_bad_products_are_refused(client, body, status):
    assert client.post("/items", json=body).status_code == status


def sheet(rows):
    book = Workbook()
    for row in rows:
        book.active.append(row)
    output = io.BytesIO()
    book.save(output)
    return output.getvalue()


def upload(client, content, commit=False, name="list.xlsx"):
    return client.post("/items/import", files={"file": (name, content)}, data={"commit": str(commit).lower()})


ROWS = [
    ["Product Name", "Stock", "Unit", "Price", "Supplier"],
    ["Dairy Milk", 30, "pcs", 20, "Choco Agency"],
    ["Maggi", None, None, 15, None],
    ["Broken", 5, "piece", "free", None],
    ["Dairy Milk", 1, "pcs", 9, None],
    [None, None, None, None, None],
    ["=HYPERLINK()", 1, "pcs", 9, None],
]


def test_upload_previews_first_then_saves(client):
    preview = upload(client, sheet(ROWS)).json()
    assert (preview["saved"], preview["add"], preview["update"], preview["error"]) == (False, 1, 1, 3)
    assert item(client, "Dairy Milk") is None and item(client, "Maggi")["price"] == 14  # nothing saved yet

    done = upload(client, sheet(ROWS), commit=True).json()
    assert done["saved"] and done["update"] == 1
    assert item(client, "Dairy Milk")["qty"] == 30
    maggi = item(client, "Maggi")
    assert (maggi["price"], maggi["qty"], maggi["unit"]) == (15, 96, "packet")  # empty cells kept the old values
    assert client.get("/activity").json()[0]["action"] == "products_imported"


def test_upload_accepts_csv_and_the_template(client):
    assert upload(client, "Name,Price\nजीरा,40\n".encode(), commit=True, name="a.csv").json()["add"] == 1
    template = client.get("/items-template.xlsx").content
    assert [c.value for c in load_workbook(io.BytesIO(template)).active[1]][:4] == ["Name", "Quantity", "Unit", "Price"]
    assert upload(client, template).json()["error"] == 0


@pytest.mark.parametrize("content,name,status", [
    (b"not a spreadsheet", "x.xlsx", 400), (sheet([["Colour"], ["red"]]), "x.xlsx", 400),
    (b"a" * 1_000_001, "x.csv", 413),
])
def test_bad_files(client, content, name, status):
    assert upload(client, content, name=name).status_code == status


def test_an_old_database_gains_the_new_column_without_losing_data(session):
    with engine.begin() as connection:
        connection.execute(text("alter table items drop column active"))
    migrate()
    create_tables()
    with engine.connect() as connection:
        assert connection.execute(text("select count(*), sum(active) from items")).one() == (15, 15)


def test_a_new_shop_can_start_empty_or_with_samples(session, anonymous):
    from app.ledger import protect, unprotect

    unprotect(engine)
    with engine.begin() as connection:
        for table in ("shop_words", "orders", "sales", "transactions", "items", "customers", "distributors"):
            connection.execute(text(f"delete from {table}"))
    protect(engine)
    assert anonymous.get("/auth/status").json() == {"needs_setup": True, "shop_empty": True}
    token = register(anonymous, sample_data=True).json()["token"]
    assert len(anonymous.get("/items", headers=auth(token)).json()) == 15


def test_an_email_address_works_as_the_username(anonymous):
    assert register(anonymous, "Shop.Owner+1@example.com").status_code in (200, 201)
    assert login(anonymous, "shop.owner+1@example.com").status_code == 200
