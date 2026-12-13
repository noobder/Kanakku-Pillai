"""Records cannot be altered, and customer data downloads as Excel."""

import io

import pytest
from openpyxl import load_workbook
from sqlalchemy import text
from sqlalchemy.exc import DatabaseError, IntegrityError

from app.db import engine

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@pytest.mark.parametrize("statement", [
    "UPDATE transactions SET amount = 1", "DELETE FROM transactions",
    "UPDATE sales SET amount = 1", "DELETE FROM sales",
    "UPDATE customers SET name = 'x'", "DELETE FROM customers",
    "DELETE FROM orders", "UPDATE orders SET lines = '[]'", "UPDATE orders SET created_at = '2000-01-01'",
])
def test_stored_records_cannot_be_changed_even_directly(client, statement):
    with pytest.raises((IntegrityError, DatabaseError), match="cannot be changed or deleted"):
        with engine.begin() as connection:
            connection.execute(text(statement))


def test_new_entries_and_delivery_status_still_work(client):
    assert client.post("/transactions", json={"customer_id": 1, "type": "udhaar", "amount": 10}).status_code == 201
    order = client.get("/orders").json()[0]
    assert client.patch(f"/orders/{order['id']}", json={"status": "Delivered"}).status_code == 200


def test_there_is_no_way_to_edit_or_delete_through_the_api(client):
    schema = client.get("/openapi.json").json()["paths"]
    changing = {(path, method) for path, methods in schema.items() for method in methods
                if method in {"put", "patch", "delete"}}
    assert changing == {("/orders/{order_id}", "patch"), ("/items/{item_id}", "patch"),
                        ("/suppliers/{supplier_id}", "patch"), ("/purchases/{purchase_id}", "patch"),
                        # not the ledger: the board's cards and the shop's own details
                        ("/pins/{pin_id}", "patch"), ("/pins/{pin_id}", "delete"), ("/shop", "put"),
                        ("/reminders/settings", "put"), ("/portal-link", "put"),
                        # a customer edit is first logged in customer_edits, which can only grow
                        ("/customers/{customer_id}", "patch")}


def test_reset_is_off_unless_enabled(client, monkeypatch):
    monkeypatch.setenv("ALLOW_DEMO_RESET", "0")
    client.post("/transactions", json={"customer_name": "Keep Me", "customer_phone": "9000000012", "type": "udhaar", "amount": 5})
    assert client.post("/reset").status_code == 403
    assert client.get("/health").json()["reset_allowed"] is False
    assert any(c["name"] == "Keep Me" for c in client.get("/customers").json())
    monkeypatch.setenv("ALLOW_DEMO_RESET", "1")
    assert client.post("/reset").status_code == 200
    # protection is back after a reset
    with pytest.raises((IntegrityError, DatabaseError)):
        with engine.begin() as connection:
            connection.execute(text("DELETE FROM transactions"))


def book(response):
    assert response.status_code == 200
    assert response.headers["content-type"] == XLSX
    assert "attachment; filename=" in response.headers["content-disposition"]
    return load_workbook(io.BytesIO(response.content))


def rows(sheet):
    return [list(row) for row in sheet.iter_rows(min_row=2, values_only=True)]


def test_export_all_customers(client):
    workbook = book(client.get("/export/customers.xlsx"))
    assert workbook.sheetnames == ["Customers", "Entries"]
    summary = rows(workbook["Customers"])
    customers = client.get("/customers").json()
    assert len(summary) == len(customers) + 1 and summary[-1][0] == "Total"
    assert {r[0]: r[4] for r in summary[:-1]} == {c["name"]: c["balance"] for c in customers}
    assert summary[-1][4] == sum(c["balance"] for c in customers)
    assert all(r[2] - r[3] == r[4] for r in summary)
    assert len(rows(workbook["Entries"])) == sum(
        len(client.get(f"/customers/{c['id']}/transactions").json()) for c in customers)
    assert workbook["Customers"].protection.sheet and workbook["Entries"].protection.sheet


def test_export_one_customer(client):
    ramesh = next(c for c in client.get("/customers").json() if c["name"] == "Ramesh Kumar")
    response = client.get(f"/export/customers/{ramesh['id']}.xlsx")
    assert "kanakku-pillai-ramesh-kumar-" in response.headers["content-disposition"]
    workbook = book(response)
    assert [r[0] for r in rows(workbook["Customers"])] == ["Ramesh Kumar"]
    assert {r[1] for r in rows(workbook["Entries"])} == {"Ramesh Kumar"}
    assert client.get("/export/customers/9999.xlsx").status_code == 404


def test_export_headings_follow_the_language(client):
    assert book(client.get("/export/customers.xlsx?lang=ta")).sheetnames[0] == "வாடிக்கையாளர்கள்"
    assert book(client.get("/export/customers.xlsx?lang=hi"))["ग्राहक"]["A1"].value == "नाम"


def test_a_name_cannot_become_an_excel_formula(client):
    name = '=HYPERLINK("http://evil.example","click")'
    client.post("/transactions", json={"customer_name": name, "customer_phone": "9000000013", "type": "udhaar", "amount": 5})
    sheet = book(client.get("/export/customers.xlsx"))["Customers"]
    cell = next(c for c in sheet["A"] if c.value == name)
    assert cell.data_type == "s"


def test_downloading_changes_nothing(client):
    before = client.get("/summary/today").json()
    client.get("/export/customers.xlsx")
    assert client.get("/summary/today").json() == before
