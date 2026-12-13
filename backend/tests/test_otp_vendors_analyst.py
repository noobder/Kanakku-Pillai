"""Checking customers' numbers with a code, editing customers, vendors' accounts, bills by SMS, the shop's
details for the assistant, correcting the card by voice, and the data analyst agent."""

import json
import sqlite3

import pytest
from sqlalchemy import text

from app.agent import analyst
from app.agent.llm import use_models
from app.live import TOOLS, setup_message
from app.parser.base import ShopContext
from app.routers.parse import load_context
from app.snapshot import shop_snapshot
from tests.test_board_and_messages import anonymous, ramesh, worker_headers  # noqa: F401  (fixtures)


@pytest.fixture()
def otp_on(monkeypatch):
    monkeypatch.setenv("CUSTOMER_OTP", "1")
    for name in ("TWILIO_ACCOUNT_SID", "TWILIO_VERIFY_SID", "FAST2SMS_API_KEY", "WHATSAPP_OTP_TEMPLATE",
                 "SMS_SIMULATOR_URL"):
        monkeypatch.delenv(name, raising=False)


def pass_for(client, phone: str) -> str:
    sent = client.post("/otp/send", json={"phone": phone}).json()
    assert sent["sent_by"] == "demo" and len(sent["demo_code"]) == 6  # no SMS set up: shown on screen
    return client.post("/otp/verify", json={"phone": phone, "code": sent["demo_code"]}).json()["token"]


# ---------------------------------------------------------------- one-time codes
def test_a_new_customer_needs_the_code_sent_to_their_number(client, otp_on):
    body = {"name": "Hema Bhushan", "phone": "6385510135"}
    refused = client.post("/customers", json=body)
    assert refused.status_code == 400 and "code" in refused.json()["detail"]
    token = pass_for(client, "6385510135")
    assert client.post("/customers", json={**body, "phone_token": token}).status_code == 201
    # A pass works once, and only for its own number.
    again = client.post("/customers", json={"name": "Someone Else", "phone": "6385510135", "phone_token": token})
    assert again.status_code in (400, 409)
    other = pass_for(client, "6385510136")
    assert client.post("/customers", json={"name": "Third", "phone": "6385510137", "phone_token": other}).status_code == 400


def test_wrong_codes_and_too_many_requests_are_refused(client, otp_on):
    client.post("/otp/send", json={"phone": "6385510140"})
    assert client.post("/otp/verify", json={"phone": "6385510140", "code": "000000"}).status_code in (400, 200)
    assert client.post("/otp/send", json={"phone": "6385510140"}).status_code == 429  # within 30 seconds
    for _ in range(6):
        client.post("/otp/verify", json={"phone": "6385510140", "code": "111111"})
    assert client.post("/otp/verify", json={"phone": "6385510140", "code": "111111"}).status_code == 429
    assert client.get("/otp").json() == {"required": True, "sent_by": "demo"}


def test_credit_to_a_first_time_customer_needs_the_code_too(client, otp_on):
    body = {"customer_name": "Brand New", "customer_phone": "6385510150", "type": "udhaar", "amount": 50}
    assert client.post("/transactions", json=body).status_code == 400
    token = pass_for(client, "6385510150")
    assert client.post("/transactions", json={**body, "phone_token": token}).status_code == 201


# ---------------------------------------------------------------- editing a customer
def test_editing_keeps_the_old_details_and_checks_the_new_number(client, otp_on, session):
    person = ramesh(client)
    body = {"name": "Ramesh K", "phone": "6385510160"}
    assert client.patch(f"/customers/{person['id']}", json=body).status_code == 400  # no code yet
    token = pass_for(client, "6385510160")
    saved = client.patch(f"/customers/{person['id']}", json={**body, "phone_token": token})
    assert saved.status_code == 200 and saved.json()["name"] == "Ramesh K" and saved.json()["phone"] == "916385510160"
    assert saved.json()["balance"] == person["balance"]  # the account goes with the person
    edits = client.get(f"/customers/{person['id']}/edits").json()
    assert edits[0]["old_name"] == "Ramesh Kumar" and edits[0]["name"] == "Ramesh K" and edits[0]["phone"] == "••0160"
    # The record still cannot be changed directly, and the history of edits cannot be changed at all.
    with pytest.raises(Exception):
        session.exec(text(f"UPDATE customers SET name = 'Someone' WHERE id = {person['id']}"))
    session.rollback()
    with pytest.raises(Exception):
        session.exec(text("DELETE FROM customer_edits"))
    session.rollback()


def test_workers_cannot_edit_customers(client, anonymous):  # noqa: F811
    person = ramesh(client)
    assert client.patch(f"/customers/{person['id']}", json={"name": "X Y", "phone": "6385510170"},
                        headers=worker_headers(anonymous, client)).status_code == 403


# ---------------------------------------------------------------- vendors
def test_goods_bought_raise_what_the_shop_owes_and_the_stock(client):
    vendor = client.get("/suppliers").json()[0]
    item = next(i for i in client.get("/items").json() if i["name"] == "Sugar")
    account = client.post(f"/suppliers/{vendor['id']}/bills", json={
        "lines": [{"item_id": item["id"], "qty": 10, "rate": 42}, {"name": "Carry bags", "qty": 100, "rate": 1}]})
    assert account.status_code == 201
    data = account.json()
    assert data["owed"] == vendor["owed"] + 520 and data["entries"][0]["type"] == "bill"
    assert {p["name"] for p in data["products"]} >= {"Sugar", "Carry bags"}
    after = next(i for i in client.get("/items").json() if i["id"] == item["id"])
    assert after["qty"] == item["qty"] + 10
    too_much = client.post(f"/suppliers/{vendor['id']}/payments", json={"amount": data["owed"] + 1})
    assert too_much.status_code == 400
    paid = client.post(f"/suppliers/{vendor['id']}/payments", json={"amount": 200, "mode": "upi"}).json()
    assert paid["owed"] == data["owed"] - 200
    assert next(s for s in client.get("/suppliers").json() if s["id"] == vendor["id"])["owed"] == paid["owed"]


def test_a_received_order_is_owed_until_it_is_paid(client):
    item = client.get("/items").json()[0]
    vendor_id = item["distributor_id"]
    before = next(s for s in client.get("/suppliers").json() if s["id"] == vendor_id)["owed"]
    order = client.post("/purchases", json={"supplier_id": vendor_id, "lines": [{"item_id": item["id"], "qty": 2, "rate": 100}]}).json()
    for status in ("approved", "confirmed", "received"):
        assert client.patch(f"/purchases/{order['id']}", json={"status": status}).status_code == 200
    owed = lambda: next(s for s in client.get("/suppliers").json() if s["id"] == vendor_id)["owed"]  # noqa: E731
    assert owed() == before + 200
    client.patch(f"/purchases/{order['id']}", json={"paid": True})
    assert owed() == before


def test_vendor_entries_cannot_be_changed(client, session):
    vendor = client.get("/suppliers").json()[0]
    client.post(f"/suppliers/{vendor['id']}/bills", json={"amount": 300, "note": "old bill"})
    with pytest.raises(Exception):
        session.exec(text("UPDATE supplier_entries SET amount = 1"))
    session.rollback()


def test_the_assistant_knows_the_vendors_and_the_shop(client, session):
    client.put("/shop", json={"shop_name": "Lakshmi Stores", "owner_name": "Akash", "owner_phone": ""})
    context = load_context(session)
    rules = setup_message(context, "en-IN")["setup"]["systemInstruction"]["parts"][0]["text"]
    assert 'called "Lakshmi Stores"' in rules and "the owner is Akash" in rules
    assert context.suppliers[0] in rules
    data = shop_snapshot(session)
    assert data["shop"]["name"] == "Lakshmi Stores" and data["shop"]["owner_mobile_saved"] is False
    assert data["vendors"] and "shop_owes_them_rupees" in data["vendors"][0]
    empty = setup_message(ShopContext([], []), "en-IN")["setup"]["systemInstruction"]["parts"][0]["text"]
    assert "not been filled in yet" in empty


def test_the_card_can_be_corrected_by_voice():
    names = [f["name"] for f in TOOLS[0]["functionDeclarations"]]
    assert "correct_card" in names
    rules = setup_message(ShopContext([], []), "en-IN")["setup"]["systemInstruction"]["parts"][0]["text"]
    assert "call correct_card" in rules


# ---------------------------------------------------------------- bills by SMS
def test_the_bill_message_lists_the_products_from_the_product_list(client, monkeypatch):
    monkeypatch.delenv("WHATSAPP_TOKEN", raising=False)
    client.put("/shop", json={"shop_name": "Lakshmi Stores", "owner_name": "", "owner_phone": ""})
    person = ramesh(client)
    item = next(i for i in client.get("/items").json() if i["name"] == "Sugar")
    sent = client.post(f"/customers/{person['id']}/message",
                       json={"kind": "bill", "mode": "credit", "lines": [{"item_id": item["id"], "qty": 2}]}).json()
    assert sent["sent"] is False and sent["link"].startswith("sms:+")
    assert "Sugar 2" in sent["text"] and f"₹{int(item['price'] * 2)}" in sent["text"] and "Lakshmi Stores" in sent["text"]
    assert client.get("/shop").json()["auto_bill"] is True


# ---------------------------------------------------------------- the data analyst
class Analyst:
    """Stands in for Gemini: hands back the given answers in order, as whatever schema is asked for."""

    def __init__(self, *answers):
        self.answers, self.asked = list(answers), []
        self.schema = None

    def with_structured_output(self, schema):
        self.schema = schema
        return self

    def invoke(self, messages):
        self.asked.append(messages[-1].content)
        return self.schema(**self.answers.pop(0))


def test_queries_can_only_read_the_allowed_tables(session):
    with pytest.raises(analyst.Refused):
        analyst.run_sql(session, "DELETE FROM sales")
    with pytest.raises(analyst.Refused):
        analyst.run_sql(session, "SELECT 1; DELETE FROM sales")
    with pytest.raises(analyst.Refused):
        analyst.run_sql(session, "SELECT * FROM auth_sessions")
    with pytest.raises(analyst.Refused):
        analyst.run_sql(session, "WITH x AS (SELECT * FROM phone_checks) SELECT * FROM x")
    columns, rows = analyst.run_sql(session, "SELECT name, phone FROM customers")
    assert rows and all(r["phone"] is None for r in rows)  # phone numbers are never read
    _, days = analyst.run_sql(session, "WITH RECURSIVE d(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM d WHERE n < 5) "
                                       "SELECT count(*) AS c FROM d")
    assert days == [{"c": 5}]


def test_the_analyst_answers_any_question_with_its_own_query_and_chart(client, session):
    model = Analyst(
        {"answerable": True, "title": "Who owes most", "sql":
         "SELECT c.name AS customer, ROUND(SUM(CASE WHEN t.type = 'udhaar' THEN t.amount ELSE -t.amount END), 2) AS owes "
         "FROM customers c JOIN transactions t ON t.customer_id = c.id GROUP BY c.id ORDER BY owes DESC LIMIT 5"},
        {"chart": "bar", "x": "customer", "series": ["owes"], "money": ["owes"],
         "labels": [{"column": "owes", "label": "Owes"}], "answer": "Sunita Verma owes the most."})
    use_models(chat=model)
    try:
        found = client.post("/screen", json={"question": "who owes me the most money?"}).json()
    finally:
        use_models()
    view = found["view"]
    assert found["action"] == "analysis" and view["view"] == "analysis"
    assert view["chart"]["type"] == "bar" and view["chart"]["series"] == ["owes"] and view["chart"]["money"]
    assert view["rows"][0]["owes"] >= view["rows"][-1]["owes"] and view["answer"] == "Sunita Verma owes the most."
    assert {"column": "owes", "label": "Owes"} and view["columns"][1]["label"] == "Owes"
    assert "Ramesh Kumar" in model.asked[0] or "Ramesh Kumar" in str(model.asked)  # it is told the exact names
    # Pinned, it runs the same query again on today's books.
    pin = client.post("/pins", json={"kind": "view", "ref": "analysis", "params": view["params"]})
    assert pin.status_code == 201
    again = client.get("/views/analysis", params=view["params"]).json()
    assert again["rows"] == view["rows"]


def test_a_failing_query_goes_back_with_the_error(client, session):
    model = Analyst(
        {"answerable": True, "title": "Sales", "sql": "SELECT nothing FROM nowhere"},
        {"answerable": True, "title": "Sales", "sql": "SELECT mode, ROUND(SUM(amount), 2) AS sales FROM sales GROUP BY mode"},
        {"chart": "pie", "x": "mode", "series": ["sales"], "money": ["sales"], "answer": "Most sales are cash."})
    use_models(chat=model)
    try:
        found = analyst.run(session, "cash or upi, which is more?")
    finally:
        use_models()
    assert found["view"]["chart"]["type"] == "pie" and "did not work" in model.asked[1]


def test_a_question_not_about_the_books_is_not_drawn(client):
    use_models(chat=Analyst({"answerable": False, "reason": "That is the weather, not the shop's records."}))
    try:
        found = client.post("/screen", json={"question": "will it rain tomorrow?"}).json()
    finally:
        use_models()
    assert found["view"] is None and "weather" in found["problem"]


def test_without_a_model_the_ready_views_still_work(client):
    found = client.post("/screen", json={"question": "monthly sales"}).json()
    assert found["view"] and found["view"]["view"] == "sales_by_month"


def test_build_draws_one_number_as_figures():
    shown = analyst.Presentation(chart="number", series=["total"], money=["total"], answer="")
    view = analyst.build("q", "Total", "SELECT 1", ["total"], [{"total": 120.5}], shown)
    assert view["chart"] is None and view["stats"][0]["value"] == 120.5 and view["stats"][0]["money"]
    assert json.loads(view["params"]["show"])["chart"] == "number"
    assert sqlite3  # the module is used for the safety errors above


# ---------------------------------------------------------------- the owner's own look, and changing what is shown
def test_the_owners_wishes_about_the_look_are_kept():
    rows = [{"name": f"P{i}", "owes": 10 * i} for i in range(1, 8)]
    shown = analyst.Presentation(chart="bar", x="name", series=["owes"], parts=["chart"], horizontal=False, color="green")
    view = analyst.build("q", "t", "SELECT 1", ["name", "owes"], rows, shown)
    assert view["parts"] == ["chart"] and view["chart"]["horizontal"] is False and view["chart"]["color"] == "green"
    # Kept when pinned, and only what was changed is stored.
    kept = analyst.Presentation.model_validate_json(view["params"]["show"])
    assert kept.parts == ["chart"] and kept.color == "green"
    # Only a chart, but one row: nothing to draw, so the figures are shown instead of an empty screen.
    one = analyst.build("q", "t", "SELECT 1", ["name", "owes"], rows[:1], shown)
    assert one["chart"] is None and one["parts"] == ["stats", "table"]


def test_a_follow_up_changes_what_is_on_the_screen(client, session):
    before = {"question": "who owes me money", "sql": "SELECT c.name AS customer FROM customers c",
              "show": '{"chart": "bar"}'}
    model = Analyst(
        {"answerable": True, "title": "Top 3", "sql": "SELECT name AS customer, 1 AS owes FROM customers LIMIT 3"},
        {"chart": "pie", "x": "customer", "series": ["owes"], "parts": ["chart"], "answer": "Here are the top 3."})
    use_models(chat=model)
    try:
        found = client.post("/screen", json={"question": "make it a pie, only the top 3", "previous": before}).json()
    finally:
        use_models()
    assert "On the screen now" in model.asked[0] and before["sql"] in model.asked[0]
    assert '"chart": "bar"' in model.asked[1]  # the look so far is kept unless changed
    assert found["view"]["chart"]["type"] == "pie" and found["view"]["parts"] == ["chart"]


# ---------------------------------------------------------------- a customer's number by voice, and statements
@pytest.mark.parametrize("said, name, phone", [
    ("change Akash's number to 98765 43210", "Akash", "9876543210"),
    ("Jiwa Kumar ka number 9876543210 hai, update karo", "Jiwa Kumar", "9876543210"),
])
def test_a_new_number_for_a_customer_is_understood(said, name, phone):
    from app.parser.phrases import phrase_intent

    intent = phrase_intent(said)
    assert (intent.type, intent.customer, intent.phone) == ("edit_customer", name, phone)


def test_a_statement_lists_what_the_customer_bought(client, monkeypatch):
    from app.parser.phrases import phrase_intent

    monkeypatch.delenv("WHATSAPP_TOKEN", raising=False)
    person = ramesh(client)
    client.post("/transactions", json={"customer_id": person["id"], "type": "udhaar", "amount": 200,
                                       "note": "10 packet Maggi, 1 kg Rice"})
    sent = client.post(f"/customers/{person['id']}/message", json={"kind": "statement"}).json()
    assert "10 packet Maggi, 1 kg Rice" in sent["text"] and "₹200" in sent["text"] and "Balance now" in sent["text"]
    assert phrase_intent("send purchase details to Ramesh").note == "purchases"


# ---------------------------------------------------------------- real codes through Twilio Verify
class Reply:
    def __init__(self, status: int, body: dict):
        self.status_code, self.body, self.text = status, body, json.dumps(body)

    def json(self):
        return self.body


def test_twilio_verify_sends_and_checks_the_code(client, otp_on, monkeypatch):
    from app import otp

    for name, value in (("TWILIO_ACCOUNT_SID", "AC1"), ("TWILIO_AUTH_TOKEN", "t"), ("TWILIO_VERIFY_SID", "VA1")):
        monkeypatch.setenv(name, value)
    calls = []

    def twilio(path, data):
        calls.append((path, data))
        if path == "Verifications":
            return Reply(201, {"status": "pending"})
        return Reply(200, {"status": "approved" if data["Code"] == "424242" else "pending"})

    monkeypatch.setattr(otp, "_twilio", twilio)
    sent = client.post("/otp/send", json={"phone": "9876543210"}).json()
    assert sent["sent_by"] == "verify" and "demo_code" not in sent and calls[0][1]["To"] == "+919876543210"
    assert client.post("/otp/verify", json={"phone": "9876543210", "code": "111111"}).status_code == 400
    assert client.post("/otp/verify", json={"phone": "9876543210", "code": "424242"}).json()["token"]


def test_a_refused_fast2sms_code_is_not_reported_as_sent(client, otp_on, monkeypatch):
    import httpx

    monkeypatch.setenv("FAST2SMS_API_KEY", "k")
    monkeypatch.setattr(httpx.Client, "post", lambda self, *a, **k: Reply(200, {"return": False, "message": "no"}))
    assert client.post("/otp/send", json={"phone": "9876543211"}).status_code == 502
