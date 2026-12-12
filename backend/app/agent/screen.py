"""The screen agent: a LangGraph graph that turns "show me ..." into what appears on the board.

    retrieve -> understand -> (show) build ----\\
                    ^      -> (custom) compute --> check -> describe -> END
                    |                              |
                    +------ retry once, told why --+     (pin / none -> END)

- retrieve:   RAG over the shop's names, nicknames and notes (knowledge.search_shop), so the model sees the right
              spelling of "Pinku ki mummy" or a misheard name before it decides.
- understand: Gemini through LangChain with structured output (ScreenPlan). Without a key, the rule phrases.
              When the caller already knows the view (the live AI chose it), no model call is made.
- build / compute: fixed code adds up the figures (app.views, app.agent.custom); the model never writes queries.
- check:      a name that matches nobody, or a chart the books cannot make, goes back to understand once with the
              reason, so the model can correct itself (a nickname, the closest name, another grouping).
- describe:   a short spoken summary from the figures, never with phone numbers.
"""

import logging
from datetime import date
from typing import Literal, Optional, TypedDict

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.runnables import RunnableConfig
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from sqlmodel import Session

from ..parser.base import VIEWS
from ..views import ViewError, build_view
from . import knowledge
from .custom import Custom, NotPossible, compute
from .llm import chat_model

log = logging.getLogger("kanakku.screen")
MAX_TRIES = 2


class ScreenPlan(BaseModel):
    """What to put on the screen for the owner's request."""

    action: Literal["show", "custom", "pin", "none"] = Field(
        description="show: one of the ready views. custom: a chart the views do not cover. pin: keep what is on "
                    "the screen now. none: not a request to see shop figures or details.")
    view: Optional[Literal[tuple(VIEWS)]] = None  # type: ignore[valid-type]
    customer: Optional[str] = Field(default=None, description="Exact customer name from the shop's list")
    item: Optional[str] = Field(default=None, description="Exact product name from the shop's list")
    worker: Optional[str] = Field(default=None, description="Exact worker name from the shop's list")
    month: Optional[str] = Field(default=None, description="YYYY-MM, for credit_by_month and income_expense")
    from_date: Optional[str] = Field(default=None, description="YYYY-MM-DD")
    to_date: Optional[str] = Field(default=None, description="YYYY-MM-DD")
    custom: Optional[Custom] = None


class ScreenState(TypedDict, total=False):
    question: str
    hint: dict  # the view and details already chosen by the caller, if any
    context: list[str]  # what retrieval found
    plan: ScreenPlan
    view: dict
    problem: str
    tries: int
    say: str


CATALOG = """Ready views (action show):
- sales_by_month: sales of each month for a year (cash, UPI, credit).
- sales_by_day: sales of each day; from_date/to_date (default the last 30 days).
- customers: every customer with what they owe and their last entry.
- customer: one customer's full account (customer).
- credit_by_month: credit given, paid and discount per customer in one month (month YYYY-MM).
- products: all products with stock, price and sales.
- product: one product: stock, price, sales per day (item).
- workers: the team and what each recorded (entries, sales, credit, payments) in a period.
- worker: one worker's activity (worker).
- notes: workers' notes. orders: restock orders.
- income_expense: income and expenses of one month (month YYYY-MM, default this month): sales against stock
  bought from suppliers and discounts, with the profit or loss. For income, expenses, spending, profit, loss,
  "P&L", "kharcha", "aay-vyay", "munafa", "varavu selavu", "laabam".
Custom chart (action custom) when no view fits: measure = sales, cash_sales, upi_sales, credit_sales,
quantity_sold, number_of_sales, credit_given, payments_received or discounts; group_by = day, week, month,
weekday, hour, product, customer, payment_mode or worker; optional dates, customer, item, worker, top, chart.
Sales are per product and payment mode (not per customer); credit, payments and discounts are per customer."""


def _rules(question: str) -> ScreenPlan:
    """Without a model: the typed-command phrases ("monthly sales", "details of Ramesh")."""
    from ..parser.phrases import phrase_intent

    intent = phrase_intent(question)
    if intent and intent.type == "show" and intent.chart in VIEWS:
        return ScreenPlan(action="show", view=intent.chart, customer=intent.customer)
    if intent and intent.type == "pin" and intent.chart == "screen":
        return ScreenPlan(action="pin")
    return ScreenPlan(action="none")


# ---------------------------------------------------------------- the nodes
def retrieve(state: ScreenState, config: RunnableConfig) -> dict:
    hint = state.get("hint") or {}
    if hint.get("view") in VIEWS and hint.get("view") not in ("customer", "product", "worker"):
        return {"context": []}  # nothing to look up
    c = config["configurable"]
    words = " ".join(filter(None, [state.get("question"), hint.get("customer"), hint.get("item"), hint.get("worker")]))
    return {"context": knowledge.search_shop(c["session"], words, c.get("key"), k=6)}


def understand(state: ScreenState, config: RunnableConfig) -> dict:
    hint = state.get("hint") or {}
    tries = state.get("tries", 0) + 1
    if not state.get("problem") and hint.get("view") in VIEWS:
        fields = {k: hint.get(k) for k in ("customer", "item", "worker", "month", "from_date", "to_date")}
        return {"plan": ScreenPlan(action="show", view=hint["view"], **fields), "tries": tries}
    model = chat_model(config["configurable"].get("key"))
    if model is None:
        return {"plan": _rules(state.get("question", "")), "tries": tries}
    system = (f"You decide what the shop owner's screen shows. Today is {date.today():%A %Y-%m-%d}.\n{CATALOG}\n"
              "Use exact names from the shop's records below. A request to see or compare figures, a person's "
              "details or a statistical question is show or custom; 'pin this' is pin; anything else is none.\n"
              "Shop records that may be relevant:\n" + "\n".join(state.get("context") or ["(none)"]))
    asked = state.get("question") or str(hint)
    if hint:
        asked += f"\n(The assistant suggested: {hint})"
    if state.get("problem"):
        asked += f"\nThe last try did not work: {state['problem']}. Correct it, or answer none."
    try:
        plan = model.with_structured_output(ScreenPlan).invoke([SystemMessage(system), HumanMessage(asked)])
    except Exception as error:  # quota, network: the phrases still work
        log.warning("screen model failed: %s", type(error).__name__)
        plan = _rules(state.get("question", ""))
    return {"plan": plan or ScreenPlan(action="none"), "tries": tries, "problem": ""}


def build(state: ScreenState, config: RunnableConfig) -> dict:
    plan = state["plan"]
    params = plan.model_dump(include={"customer", "item", "worker", "month", "from_date", "to_date"}, exclude_none=True)
    try:
        return {"view": build_view(config["configurable"]["session"], plan.view or "", params), "problem": ""}
    except ViewError as error:
        names = {"no_customer": "customer", "no_item": "product", "no_worker": "worker"}
        what = names.get(error.reason)
        return {"problem": f"no {what} called {error.detail.get('name')}" if what else error.reason}


def custom_chart(state: ScreenState, config: RunnableConfig) -> dict:
    spec = state["plan"].custom
    if spec is None:
        return {"problem": "the custom chart was not described"}
    try:
        return {"view": compute(config["configurable"]["session"], spec), "problem": ""}
    except NotPossible as error:
        return {"problem": str(error)}


def describe(state: ScreenState) -> dict:
    view = state.get("view")
    if not view:
        return {"say": state.get("problem") or ""}
    from ..routers.shop import rupees

    shown = lambda s: rupees(s["value"]) if s["money"] and isinstance(s["value"], (int, float)) else (  # noqa: E731
        f"{s['value']:g}" if isinstance(s["value"], float) else str(s["value"]))
    figures = ", ".join(f"{s['key'].replace('_', ' ')} {shown(s)}" for s in view["stats"][:3])
    title = view.get("subject") or view["view"].replace("_", " ")
    return {"say": f"{title}: {figures}."}


# ---------------------------------------------------------------- the edges
def after_understand(state: ScreenState) -> str:
    return {"show": "build", "custom": "custom_chart"}.get(state["plan"].action, END)


def after_work(state: ScreenState) -> str:
    if state.get("problem") and state.get("tries", 0) < MAX_TRIES:
        return "understand"
    return "describe"


def _graph():
    graph = StateGraph(ScreenState)
    graph.add_node("retrieve", retrieve)
    graph.add_node("understand", understand)
    graph.add_node("build", build)
    graph.add_node("custom_chart", custom_chart)
    graph.add_node("describe", describe)
    graph.add_edge(START, "retrieve")
    graph.add_edge("retrieve", "understand")
    graph.add_conditional_edges("understand", after_understand, ["build", "custom_chart", END])
    graph.add_conditional_edges("build", after_work, ["understand", "describe"])
    graph.add_conditional_edges("custom_chart", after_work, ["understand", "describe"])
    graph.add_edge("describe", END)
    return graph.compile()


SCREEN_AGENT = _graph()


def run(session: Session, question: str = "", hint: Optional[dict] = None, key: Optional[str] = None) -> dict:
    """{"action": show|custom|pin|none, "view": view or None, "say": short summary, "problem": why not}"""
    hint = {k: v for k, v in (hint or {}).items() if v}
    state = SCREEN_AGENT.invoke({"question": question[:400], "hint": hint, "tries": 0},
                                {"configurable": {"session": session, "key": key}, "recursion_limit": 12})
    plan = state.get("plan") or ScreenPlan(action="none")
    view = state.get("view")
    return {"action": plan.action, "view": view, "say": state.get("say", ""),
            "problem": "" if view else state.get("problem", "")}
