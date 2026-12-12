"""The screen agent (LangGraph), custom charts, and the shop's knowledge (RAG), on stand-in models."""

import json

import pytest
from langchain_core.embeddings import DeterministicFakeEmbedding

from app.agent import knowledge, screen
from app.agent.custom import Custom
from app.agent.llm import use_models
from app.models import ChatMessage
from tests.test_board_and_messages import anonymous, worker_headers  # noqa: F401  (fixtures)
from tests.test_live import TOKEN, gemini, next_json, opened, start  # noqa: F401  (fixtures)


class Planner:
    """Stands in for Gemini with structured output: hands back the plans given, one per call."""

    def __init__(self, *plans):
        self.plans, self.asked = list(plans), []

    def with_structured_output(self, schema):
        return self

    def invoke(self, messages):
        self.asked.append(messages[-1].content)
        system = messages[0].content
        self.context = system
        plan = self.plans.pop(0) if len(self.plans) > 1 else self.plans[0]
        return screen.ScreenPlan(**plan)


@pytest.fixture(autouse=True)
def signed_in(client):
    TOKEN[0] = client.token
    yield
    use_models()


def test_a_view_chosen_by_the_caller_needs_no_model(session):
    result = screen.run(session, "", {"view": "customer", "customer": "ramesh"})
    assert result["action"] == "show" and result["view"]["subject"] == "Ramesh Kumar"
    assert "₹1,250" in result["say"] and result["view"]["phone"] not in result["say"]


def test_without_a_model_the_typed_phrases_still_work(session):
    assert screen.run(session, "show me the monthly sales")["view"]["view"] == "sales_by_month"
    assert screen.run(session, "show the workers")["view"]["view"] == "workers"
    assert screen.run(session, "tell me a joke") == {"action": "none", "view": None, "say": "", "problem": ""}


def test_the_model_can_ask_for_a_chart_nobody_built(session, client):
    spec = {"title": "Sales by weekday", "measure": "sales", "group_by": "weekday"}
    use_models(chat=Planner({"action": "custom", "custom": spec}))
    view = screen.run(session, "sales by weekday")["view"]
    assert view["view"] == "custom" and view["subject"] == "Sales by weekday"
    assert [r["label"] for r in view["chart"]["data"]] == ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    last_30 = client.get("/views/sales_by_day").json()
    assert next(s["value"] for s in view["stats"] if s["key"] == "total") == next(
        s["value"] for s in last_30["stats"] if s["key"] == "total_sales")
    # the same chart again from its saved form, as a pinned card does
    again = client.get("/views/custom", params={"spec": view["params"]["spec"]}).json()
    assert again["rows"] == view["rows"]


def test_a_wrong_name_goes_back_to_the_model_once_with_the_reason(session):
    planner = Planner({"action": "show", "view": "customer", "customer": "Mohan Lal"},
                      {"action": "show", "view": "customer", "customer": "Ramesh Kumar"})
    use_models(chat=planner)
    result = screen.run(session, "show remesh's account")
    assert result["view"]["subject"] == "Ramesh Kumar" and len(planner.asked) == 2
    assert "did not work: no customer called Mohan Lal" in planner.asked[1]


def test_what_the_books_cannot_answer_is_said_plainly(session):
    spec = {"title": "Credit per product", "measure": "credit_given", "group_by": "product"}
    use_models(chat=Planner({"action": "custom", "custom": spec}))
    result = screen.run(session, "credit per product")
    assert result["view"] is None and "per customer, not per product" in result["problem"]


def test_retrieval_puts_the_shops_nicknames_in_front_of_the_model(session, client):
    client.post("/shop-words", json={"word": "Pinku ki mummy", "target_type": "customer", "target_id": 1})
    planner = Planner({"action": "show", "view": "customer", "customer": "Ramesh Kumar"})
    use_models(chat=planner, embeddings=DeterministicFakeEmbedding(size=32))
    screen.run(session, "show pinku ki mummy's account")
    assert '"Pinku ki mummy" is the shop\'s word for the customer' in planner.context


def test_hybrid_search_finds_names_guide_passages_and_earlier_talk(session):
    use_models(embeddings=DeterministicFakeEmbedding(size=32))
    assert any("Ramesh Kumar" in line for line in knowledge.search_shop(session, "rames kumar"))
    assert knowledge.search_guide("how do I add a salesman")[0].startswith("Orders and suppliers")
    session.add(ChatMessage(user_id=1, user_name="Tester", who="you", text="the milk man did not come today"))
    session.commit()
    assert any("milk man" in line for line in knowledge.recall(session, 1, "milkman"))
    assert not any("919" in d.page_content for d in knowledge.shop_docs(session))  # no phone numbers


def test_workers_view_and_the_screen_endpoint(client, anonymous):
    team = client.get("/views/workers").json()
    assert team["rows"] and {"name", "role", "entries"} <= set(team["rows"][0])
    shown = client.post("/screen", json={"question": "show the workers"}).json()
    assert shown["action"] == "show" and shown["view"]["view"] == "workers"
    assert anonymous.post("/screen", json={"question": "x"}, headers=worker_headers(anonymous, client)).status_code == 403


def test_a_custom_chart_can_be_pinned(client):
    spec = Custom(title="Credit by customer", measure="credit_given", group_by="customer").model_dump_json()
    pin = client.post("/pins", json={"kind": "view", "ref": "custom", "params": {"spec": spec}}).json()
    assert json.loads(pin["body"]["params"]["spec"])["measure"] == "credit_given"
    assert pin["body"]["subject"] == "Credit by customer"


def test_the_live_ai_sends_the_owners_words_to_the_agent(client, gemini):
    spec = {"title": "Best sellers this week", "measure": "quantity_sold", "group_by": "product"}
    use_models(chat=Planner({"action": "custom", "custom": spec}))
    fake = gemini()
    with opened(client) as socket:
        start(socket)
        fake.call("show_on_screen", "s1", request="which products sold the most this week")
        shown = next_json(socket, "show")["data"]
        assert shown["view"] == "custom" and shown["subject"] == "Best sellers this week"
        assert fake.response()["status"] == "shown"
        fake.call("app_help", "h1", question="how do I add a salesman")
        assert "add salesman Kumar" in fake.response()["guide"][0]
