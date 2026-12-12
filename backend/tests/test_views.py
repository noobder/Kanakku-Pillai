"""'Show me ...': views worked out from the books for the big screen, by API, typed command and the live AI."""

import pytest

from app.live import tidy
from app.parser import parse_command
from app.parser.base import VIEWS
from app.views import BUILDERS, for_the_ai
from tests.test_board_and_messages import anonymous, worker_headers  # noqa: F401  (fixtures)
from tests.test_live import TOKEN, KEY, gemini, next_json, opened, start  # noqa: F401  (fixtures)


@pytest.fixture(autouse=True)
def signed_in(client):
    TOKEN[0] = client.token


def test_every_view_the_ai_can_ask_for_exists():
    assert sorted(VIEWS) == sorted(BUILDERS)


@pytest.mark.parametrize("name", ["sales_by_month", "sales_by_day", "customers", "credit_by_month", "products", "notes", "orders",
                                  "income_expense"])
def test_each_view_has_figures_columns_and_rows(client, name):
    view = client.get(f"/views/{name}").json()
    assert view["view"] == name and view["stats"] and view["columns"]
    keys = {c["key"] for c in view["columns"]}
    assert all(set(row) >= keys for row in view["rows"])


def test_monthly_sales_add_up_to_the_sales_in_the_books(client):
    view = client.get("/views/sales_by_month").json()
    assert len(view["rows"]) == 12 and view["chart"]["series"] == ["cash", "upi", "credit"]
    for row in view["rows"]:
        assert row["total"] == round(row["cash"] + row["upi"] + row["credit"], 2)
    this_month = view["rows"][0]  # newest first
    assert next(s["value"] for s in view["stats"] if s["key"] == "this_month") == this_month["total"]


def test_one_customer_by_a_spoken_name(client):
    view = client.get("/views/customer", params={"customer": "ramesh"}).json()
    assert view["subject"] == "Ramesh Kumar" and view["phone"]  # the phone is for the screen
    assert next(s["value"] for s in view["stats"] if s["key"] == "balance") == 1250
    assert client.get("/views/customer", params={"customer": "Nobody Here"}).status_code == 404
    assert client.get("/views/credit_by_month", params={"month": "May"}).status_code == 400
    assert client.get("/views/nothing").status_code == 404


def test_workers_cannot_see_views(anonymous, client):
    assert anonymous.get("/views/customers", headers=worker_headers(anonymous, client)).status_code == 403


def test_a_view_can_be_pinned_once(client):
    pin = client.post("/pins", json={"kind": "view", "ref": "customer", "params": {"customer": "Ramesh Kumar", "bad": "x"}}).json()
    assert pin["body"] == {"params": {"customer": "Ramesh Kumar"}, "subject": "Ramesh Kumar"}
    again = client.post("/pins", json={"kind": "view", "ref": "customer", "params": {"customer": "Ramesh Kumar"}}).json()
    assert again["id"] == pin["id"]
    assert client.post("/pins", json={"kind": "view", "ref": "customer", "params": {"customer": "Nobody"}}).status_code == 404


@pytest.mark.parametrize("text, view, customer", [
    ("show me the monthly sales", "sales_by_month", None),
    ("display daily sales on the board", "sales_by_day", None),
    ("monthly list", "credit_by_month", None),
    ("list of customers", "customers", None),
    ("show me Ramesh's account", "customer", "Ramesh Kumar"),
    ("details of ramesh kumar", "customer", "Ramesh Kumar"),
])
def test_typed_requests_to_see_things(context, text, view, customer):
    intent = parse_command(text, context)
    assert (intent.type, intent.chart, intent.customer) == ("show", view, customer)


def test_credit_on_an_account_is_not_a_request_to_see_it(context):
    assert parse_command("add 520 to Ramesh's account", context).type == "add_credit"


def test_the_ai_puts_a_view_on_the_screen_and_hears_no_phone_numbers(client, gemini):
    fake = gemini()
    with opened(client) as socket:
        start(socket)
        fake.call("show_on_screen", "s1", view="customer", customer="Ramesh")
        shown = next_json(socket, "show")["data"]
        assert shown["view"] == "customer" and shown["subject"] == "Ramesh Kumar" and shown["phone"]
        answer = fake.response()
        assert answer["status"] == "shown" and answer["figures"]["stats"]["balance"] == 1250
        assert shown["phone"] not in str(answer)
        fake.call("show_on_screen", "s2", view="customer", customer="Nobody Here")
        assert fake.response()["status"] == "not_possible"


def test_spoken_text_is_tidied_for_the_screen():
    assert tidy("Yes, I am here!How can I help  you today ?") == "Yes, I am here! How can I help you today?"
    assert tidy("You got Rs 1,500.That is all") == "You got Rs 1,500. That is all"


def test_the_ai_is_told_to_speak_plain_sentences():
    from app.live import RULES
    assert '"nga"' in RULES and "Anything else?" in RULES and "show_on_screen" in RULES


def test_income_and_expenses_of_the_month_add_up(client, session):
    from datetime import date, datetime

    from sqlmodel import select

    from app.models import Purchase, Sale

    view = client.get("/views/income_expense").json()
    stats = {s["key"]: s["value"] for s in view["stats"]}
    first = datetime.combine(date.today().replace(day=1), datetime.min.time())
    sales = sum(s.amount for s in session.exec(select(Sale).where(Sale.created_at >= first)).all())
    bought = [p for p in session.exec(select(Purchase).where(Purchase.status == "received")).all() if p.updated_at >= first]
    cost = lambda p: sum(line["qty"] * line["rate"] for line in p.lines)
    assert stats["income"] == round(sales, 2) and sales > 0
    assert stats["expenses"] >= round(sum(cost(p) for p in bought), 2) > 0  # stock bought, plus any discounts
    assert stats["net"] == round(stats["income"] - stats["expenses"], 2)
    assert stats["unpaid_suppliers"] == round(sum(cost(p) for p in bought if not p.paid), 2)
    for row in view["rows"]:
        assert row["expenses"] == round(row["stock_bought"] + row["discounts"], 2)
        assert row["net"] == round(row["income"] - row["expenses"], 2)
    assert view["chart"]["series"] == ["income", "expenses"] and view["subject"] == date.today().isoformat()[:7]
    told = for_the_ai(view)
    assert told["breakdown"]["cash_sales"] > 0 and "net" in told["stats"]
    assert client.get("/views/income_expense", params={"month": "2020-01"}).json()["rows"] == []


@pytest.mark.parametrize("text", ["income and expense statement", "show me this month's income and expenses",
                                  "profit and loss", "show the expenses", "P&L", "kharcha"])
def test_asking_for_income_and_expenses(context, text):
    intent = parse_command(text, context)
    assert (intent.type, intent.chart) == ("show", "income_expense")


def test_the_screen_agent_shows_income_and_expenses_without_a_model(session):
    from app.agent import screen

    result = screen.run(session, "display the income and expense statement for this month", {}, None)
    assert result["action"] == "show" and result["view"]["view"] == "income_expense"
