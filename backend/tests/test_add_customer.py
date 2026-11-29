"""Adding a customer from the Credit page."""

import pytest


def add(client, name, phone=""):
    return client.post("/customers", json={"name": name, "phone": phone})


def test_new_customer_is_listed_and_can_be_spoken_about(client):
    created = add(client, "  Meena   Kumari ", "98765 43210")
    assert created.status_code == 201
    assert (created.json()["name"], created.json()["phone"], created.json()["balance"]) == (
        "Meena Kumari", "919876543210", 0)
    assert len(client.get("/customers").json()) == 9
    parsed = client.post("/parse", json={"text": "Meena Kumari ka 50 udhaar likho"}).json()
    assert parsed["customer_id"] == created.json()["id"]
    assert client.get("/export/customers.xlsx").status_code == 200


@pytest.mark.parametrize("phone,stored", [
    ("", ""), ("9876543210", "919876543210"), ("+91 98765-43210", "919876543210"),
    ("09876543210", "919876543210"), ("+971 50 123 4567", "971501234567"),
])
def test_phone_numbers_are_ready_for_whatsapp(client, phone, stored):
    assert add(client, "Phone Test", phone).json()["phone"] == stored


@pytest.mark.parametrize("name,phone,status", [
    ("", "", 400), ("   ", "", 400), ("500", "", 400), ("do udhaar", "", 400), ("x" * 61, "", 422),
    ("Valid Name", "12345", 400), ("Valid Name", "call me", 400),
    ("ramesh KUMAR", "", 409), ("Sharma ji", "", 409),
])
def test_refused(client, name, phone, status):
    response = add(client, name, phone)
    assert response.status_code == status
    assert len(client.get("/customers").json()) == 8


def test_error_in_the_chosen_language(client):
    response = client.post("/customers", json={"name": "Gupta ji"}, headers={"Accept-Language": "ta"})
    assert "ஏற்கனவே" in response.json()["detail"]
