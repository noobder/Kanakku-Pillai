"""Employees, the notes they leave, and the voice commands added with them."""

import pytest

from app.auth import hash_password, new_token
from app.models import User
from app.parser import parse_command


@pytest.fixture()
def employee(client, session):
    user = User(name="Kumar", username="kumar", password_hash=hash_password("secret123"),
                role="employee", status="active")
    session.add(user)
    session.flush()
    token = new_token(session, user)
    session.commit()
    return {"Authorization": f"Bearer {token}"}


def test_the_master_approves_someone_as_employee(client):
    new = client.post("/auth/register", json={"name": "Mani", "username": "mani", "password": "secret123"}).json()
    done = client.post(f"/users/{new['user']['id']}/employee").json()
    assert (done["role"], done["status"]) == ("employee", "active")


@pytest.mark.parametrize("method,path,body", [
    ("get", "/dashboard", None), ("get", "/export/customers.xlsx", None), ("get", "/orders", None),
    ("get", "/suppliers", None), ("get", "/purchases", None), ("get", "/users", None),
    ("patch", "/items/1", {"active": False}), ("patch", "/items/1", {"price": 1}),
    ("post", "/shop-words", {"word": "x", "target_type": "item", "target_id": 1}),
    ("post", "/notes/1/done", {}),
])
def test_the_owners_side_is_closed_to_employees(client, employee, method, path, body):
    kwargs = {"json": body} if body is not None else {}
    assert getattr(client, method)(path, headers=employee, **kwargs).status_code == 403


def test_employees_can_do_the_counter_work(client, employee):
    assert client.post("/customers", headers=employee, json={"name": "Meena", "phone": "9000000014"}).status_code == 201
    made = client.post("/items", headers=employee, json={"name": "Dairy Milk", "price": 20, "qty": 5, "unit": "piece"})
    assert made.status_code == 201
    assert client.patch(f"/items/{made.json()['id']}", headers=employee, json={"add_qty": 5}).status_code == 200


def test_notes_reach_the_owner_and_employees_see_only_their_own(client, employee):
    client.post("/notes", json={"text": "Owner's own"})
    mine = client.post("/notes", headers=employee, json={"text": "  Milk did not   come "}).json()
    assert (mine["author"], mine["text"], mine["done"]) == ("Kumar", "Milk did not come", False)
    assert [n["text"] for n in client.get("/notes", headers=employee).json()] == ["Milk did not come"]
    assert len(client.get("/notes").json()) == 2
    assert client.post(f"/notes/{mine['id']}/done").json()["done"] is True
    assert client.post("/notes", json={"text": "   "}).status_code == 400


@pytest.mark.parametrize("text,kind,field,value", [
    ("leave a note for the owner: don't order sugar", "leave_note", "note", "don't order sugar"),
    ("tell the owner the milk man did not come", "leave_note", "note", "the milk man did not come"),
    ("मालिक को बताओ कि दूध नहीं आया", "leave_note", "note", "दूध नहीं आया"),
    ("முதலாளியிடம் சொல்லு பால் வரவில்லை", "leave_note", "note", "பால் வரவில்லை"),
    ("add customer Meena Kumari", "add_customer", "customer", "Meena Kumari"),
    ("add a new customer named Selvi", "add_customer", "customer", "Selvi"),
    ("नया ग्राहक मीना", "add_customer", "customer", "मीना"),
    ("புதிய வாடிக்கையாளர் செல்வி", "add_customer", "customer", "செல்வி"),
    ("open products", "open_page", "page", "stock"),
    ("show me the credit book", "open_page", "page", "udhaar"),
])
def test_new_voice_commands_work_without_gemini(context, text, kind, field, value):
    intent = parse_command(text, context)
    assert (intent.type, getattr(intent, field)) == (kind, value)


@pytest.mark.parametrize("text", ["delete Maggi", "remove product Sugar"])
def test_nothing_is_deleted_by_voice(context, text):
    assert parse_command(text, context).type in ("unknown", "stock_check")
