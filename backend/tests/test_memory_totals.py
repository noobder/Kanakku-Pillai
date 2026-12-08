"""Exact totals for the AI, and what the live conversation is told."""

from datetime import date, timedelta

from app.live import setup_message
from app.routers.parse import load_context
from app.snapshot import report, shop_snapshot


def test_totals_are_exact_and_match_the_dashboard(client, session):
    today = date.today()
    figures = report(session, today, today)
    summary = client.get("/summary/today").json()
    assert figures["sales_rupees"] == summary["total_sales"]
    assert figures["payments_received_rupees"] == summary["payments_collected"]
    client.post("/transactions", json={"customer_id": 1, "type": "udhaar", "amount": 120.5})
    name = client.get("/customers").json()
    ramesh = next(c["name"] for c in name if c["id"] == 1)
    assert report(session, today, today, customer=ramesh)["credit_given_rupees"] >= 120.5
    assert "error" in report(session, today, today, customer="Nobody At All")
    assert report(session, today - timedelta(days=900), today - timedelta(days=800))["sales_rupees"] == 0


def test_ready_totals_and_todays_date_are_given(session):
    data = shop_snapshot(session)
    assert str(date.today().year) in data["date_today"]
    assert {"today", "yesterday", "this_month", "last_month"} <= set(data["ready_totals"])


def test_the_conversation_gets_memory_and_search_only_when_allowed(session):
    context = load_context(session)
    plain = setup_message(context, "en-IN", "05 Dec They: my daughter is Meena")["setup"]
    assert "my daughter is Meena" in plain["systemInstruction"]["parts"][0]["text"]
    assert not any("googleSearch" in t for t in plain["tools"])
    assert any("googleSearch" in t for t in setup_message(context, "en-IN", search=True)["setup"]["tools"])
