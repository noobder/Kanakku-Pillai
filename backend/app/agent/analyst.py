"""The data analyst agent: any question about the shop's figures becomes a query, a chart and a spoken answer.

    names -> write_query -> run_query --(error or nothing found, tried < 3)--> write_query (told why)
                                      \\-> present -> END

- write_query: Gemini (LangChain, structured output) writes ONE read-only SQL query over the tables described
  in SCHEMA, using the exact names of the shop's customers, products, vendors and workers.
- run_query:   the query runs inside SQLite with an authorizer that allows only reading the listed tables and
  columns. Writing, PRAGMA, ATTACH, other tables, phone numbers and passwords are refused by the database itself,
  so a wrong or malicious query can never change or leak anything. Long queries are stopped; at most 500 rows.
- present:     Gemini picks the chart that fits (bar, line, area, pie, stacked bars, one number or a table), names
  the columns in the owner's language and writes a short answer from the rows it got. The figures on the screen
  come from the query, never from the model.

Without a model (no key) the caller falls back to the screen agent's ready views.
"""

import json
import logging
import re
import sqlite3
import time
from datetime import date
from typing import Literal, Optional, TypedDict

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.runnables import RunnableConfig
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..models import Customer, Distributor, Item, User
from .llm import chat_model

log = logging.getLogger("kanakku.analyst")
MAX_ROWS = 500
MAX_TRIES = 3
SECONDS = 3.0  # the longest a query may run
LANGUAGE = {"en": "English", "hi": "Hindi (Devanagari script)", "ta": "Tamil (Tamil script)"}

# What the analyst may read. Anything else (phone numbers, passwords, sign-in tokens, codes) is refused.
READABLE = {
    "sales": {"id", "item_id", "qty", "amount", "mode", "note", "created_at"},
    "items": {"id", "name", "qty", "unit", "price", "avg_daily_sales", "case_size", "distributor_id", "active",
              "reorder_level", "aliases"},
    "customers": {"id", "name"},
    "transactions": {"id", "customer_id", "type", "amount", "mode", "note", "lines", "created_at"},
    "distributors": {"id", "name"},
    "supplier_entries": {"id", "distributor_id", "type", "amount", "mode", "lines", "note", "purchase_id", "created_at"},
    "purchases": {"id", "distributor_id", "status", "lines", "pay_mode", "paid", "source", "created_at", "updated_at"},
    "users": {"id", "name", "role", "status", "created_at"},
    "activity": {"id", "user_id", "user_name", "action", "detail", "created_at"},
    "notes": {"id", "user_id", "user_name", "text", "done", "created_at"},
    "orders": {"id", "distributor_id", "lines", "status", "created_at"},
    "customer_orders": {"id", "name", "customer_id", "lines", "total", "pickup", "status", "pay_choice", "paid", "pay_mode",
                        "created_at", "updated_at"},
}

SCHEMA = """SQLite. Times are local text 'YYYY-MM-DD HH:MM:SS.ffffff': use date(created_at), strftime('%Y-%m', created_at),
strftime('%w', created_at) (0 = Sunday), strftime('%H', created_at), date('now', 'localtime', '-6 days').
Money is in rupees. Only these tables and columns can be read:
- sales(id, item_id, qty, amount, mode, note, created_at): every sale. mode 'cash' | 'upi' | 'credit'. Sales of a
  product have item_id (JOIN items). Credit given as a plain amount has item_id NULL and note 'Udhaar: <customer>';
  credit sales of products also have note 'Udhaar: <customer>'. Total sales = SUM(amount). Profit is not stored.
- items(id, name, qty, unit, price, avg_daily_sales, case_size, distributor_id, active, reorder_level, aliases):
  products. qty = stock now in unit, price = selling price per unit, active = 1 for products still sold,
  distributor_id = the vendor it is bought from.
- customers(id, name).
- transactions(id, customer_id, type, amount, mode, note, lines, created_at): customers' credit accounts. type
  'udhaar' = credit given (they owe more); type 'payment' = they paid (mode 'cash' | 'upi') or got a discount (mode
  'discount'). What a customer owes = SUM(CASE WHEN type = 'udhaar' THEN amount ELSE -amount END). lines is JSON
  [{item_id, name, qty, unit, rate, amount}]: the products bought on that credit entry (FROM transactions t,
  json_each(t.lines) j, json_extract(j.value, '$.name')). Older entries have [] and the products, if any, in note.
  For one entry (the latest, a date's), pick the entry first in a subquery (WHERE t.id = (SELECT max(id) FROM
  transactions WHERE ...)) and then expand its lines: never LIMIT after json_each, which drops products.
- distributors(id, name): vendors and salespeople the shop buys from.
- supplier_entries(id, distributor_id, type, amount, mode, lines, note, purchase_id, created_at): the shop's account
  with each vendor. type 'bill' = goods bought (the shop owes more), 'payment' = the shop paid. What the shop owes =
  SUM(CASE WHEN type = 'bill' THEN amount ELSE -amount END). lines is JSON [{name, qty, unit, rate}].
- purchases(id, distributor_id, status, lines, pay_mode, paid, source, created_at, updated_at): restock orders.
  status 'draft' | 'rates' | 'approved' | 'confirmed' | 'received' | 'cancelled'. lines is JSON
  [{item_id, name, qty, unit, rate}]: FROM purchases, json_each(purchases.lines) j, json_extract(j.value, '$.rate').
- users(id, name, role, status, created_at): the team. role 'master' (the owner) | 'admin' | 'employee'.
- activity(id, user_id, user_name, action, detail, created_at): who did what. action 'sale' (detail: item, qty,
  unit, amount, mode), 'credit' (customer, amount), 'payment' (customer, amount), 'discount', 'customer_added',
  'product_added', 'login', ... Read detail with json_extract(detail, '$.amount').
- notes(id, user_id, user_name, text, done, created_at): messages from workers to the owner.
- orders(id, distributor_id, lines, status, created_at): orders the shop sent to a vendor on WhatsApp (place
  order). status 'Sent' | 'Delivered'. lines is JSON [{item_id, name, qty, unit}].
- customer_orders(id, name, customer_id, lines, total, pickup, status, pay_choice, paid, pay_mode, created_at, updated_at): orders CUSTOMERS placed
  online from their phone (QR code). status 'new' | 'accepted' | 'ready' | 'completed' | 'cancelled'; pay_choice is
  what the customer chose on their phone; pay_mode 'cash' | 'upi' | 'credit' once the bill is saved (paid = 1).
  customer_id is their customers.id. lines is JSON [{item_id, name, qty, unit, rate, amount}].
Orders to vendors are kept in TWO tables: orders (sent on WhatsApp) and purchases (restock orders). For any question
about orders placed, show both: SELECT ... FROM orders UNION ALL SELECT ... FROM purchases, with a column saying
which. Goods received from a vendor are bills in supplier_entries.
Show people and things by name, never an id: JOIN customers, items or distributors for the name. Never show a lines
column as JSON: write it out, e.g. (SELECT group_concat(json_extract(j.value, '$.name') || ' ' ||
json_extract(j.value, '$.qty') || ' ' || json_extract(j.value, '$.unit'), ', ') FROM json_each(o.lines) j)."""


class Query(BaseModel):
    """One read-only SQL query that answers the owner's question."""

    answerable: bool = Field(description="false when the question is not about the shop's own records")
    reason: str = Field(default="", description="When not answerable: why, in one short sentence")
    title: str = Field(default="", max_length=80, description="A short title for the screen, in the owner's language")
    sql: str = Field(default="", description="One SQLite SELECT (or WITH ... SELECT) statement, no semicolon")


class Label(BaseModel):
    column: str
    label: str = Field(description="What the column is called on the screen, in the owner's language, 1-3 words")


COLOURS = ["blue", "green", "red", "orange", "purple", "teal", "pink", "grey"]
PARTS = ["stats", "chart", "table"]


class Presentation(BaseModel):
    """How to show the rows, and what to say about them. The owner's own wishes about the look come first."""

    chart: Literal["bar", "line", "area", "pie", "stacked_bar", "number", "table"] = Field(
        description="line/area: a value over time. bar: compare names or a few periods. stacked_bar: parts of a "
                    "total per name or period. pie: shares of one total, at most 8 parts. number: a single figure. "
                    "table: a list with no single measure to draw.")
    x: Optional[str] = Field(default=None, description="The column along the axis (dates, months, names)")
    series: list[str] = Field(default_factory=list, description="Numeric columns to draw, at most 3")
    money: list[str] = Field(default_factory=list, description="Columns that are rupees")
    labels: list[Label] = Field(default_factory=list)
    parts: list[Literal["stats", "chart", "table"]] = Field(
        default_factory=lambda: list(PARTS),
        description="What to show: stats = the key figures (total, average, highest), chart, table. All three unless "
                    "the owner asked for less ('only the chart', 'just the list', 'only the total' = stats)")
    horizontal: Optional[bool] = Field(default=None, description="Bars: true = sideways (names down the side), false "
                                                                 "= upright columns. Only if the owner said so")
    color: Optional[Literal["blue", "green", "red", "orange", "purple", "teal", "pink", "grey"]] = Field(
        default=None, description="The colour of the chart, only if the owner asked for one")
    answer: str = Field(default="", description="One to three short spoken sentences in the owner's language with the main "
                                    "figures, using only numbers in the rows. No phone numbers. Rupees as ₹.")


class AnalystState(TypedDict, total=False):
    question: str
    previous: dict  # what the screen shows now (question, sql, show), for "make it a pie" or "only the top 5"
    lang: str
    names: str
    query: Query
    rows: list[dict]
    columns: list[str]
    problem: str
    tries: int
    view: dict


class Refused(ValueError):
    """The query tried to do something other than read the allowed tables."""


# ---------------------------------------------------------------- running a query safely
def _authorizer_for(tables: set[str]):
    """Allows reading only READABLE. A name that is no table of the database is the query's own WITH table, whose
    reads of real tables are checked one by one."""

    def check(action, arg1, arg2, db, source):
        if action == sqlite3.SQLITE_READ and arg1 not in tables and arg1 not in ("sqlite_master", "sqlite_schema"):
            return sqlite3.SQLITE_OK
        return _authorizer(action, arg1, arg2, db, source)

    return check


def _authorizer(action, arg1, arg2, _db, _source):
    if action in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_RECURSIVE):
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_FUNCTION:
        return sqlite3.SQLITE_DENY if (arg2 or "").lower() in ("load_extension", "readfile", "writefile") else sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_READ:
        if arg1 in ("json_each", "json_tree"):  # reading JSON columns of the tables above
            return sqlite3.SQLITE_OK
        columns = READABLE.get(arg1 or "")
        if columns is None:
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK if not arg2 or arg2 in columns else sqlite3.SQLITE_IGNORE  # a hidden column reads NULL
    return sqlite3.SQLITE_DENY  # INSERT, UPDATE, DELETE, PRAGMA, ATTACH, CREATE, DROP, transactions ...


def clean_sql(sql: str) -> str:
    sql = re.sub(r"^```(?:sql)?|```$", "", sql.strip(), flags=re.I).strip().rstrip(";").strip()
    if not re.match(r"(?is)^(select|with)\b", sql):
        raise Refused("Only a SELECT query is allowed.")
    if ";" in sql:
        raise Refused("Only one statement is allowed.")
    return sql


def run_sql(session: Session, sql: str) -> tuple[list[str], list[dict]]:
    """Rows of a read-only query, with the database refusing anything else. Raises Refused or sqlite3.Error."""
    sql = clean_sql(sql)
    raw = session.connection().connection.dbapi_connection
    tables = {row[0] for row in raw.execute("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')")}
    deadline = time.monotonic() + SECONDS
    raw.set_authorizer(_authorizer_for(tables))
    raw.set_progress_handler(lambda: 1 if time.monotonic() > deadline else 0, 5000)
    try:
        cursor = raw.execute(sql)
        found = cursor.fetchmany(MAX_ROWS)
        columns = [d[0] for d in cursor.description or []]
        cursor.close()
    except sqlite3.DatabaseError as error:
        if "not authorized" in str(error) or "prohibited" in str(error):
            raise Refused("That query reads something it may not (only the listed tables and columns).")
        if "interrupted" in str(error):
            raise Refused("The query took too long. Make it simpler.")
        raise
    finally:
        raw.set_authorizer(None)
        raw.set_progress_handler(None, 0)
    rows = [{c: _tidy(v) for c, v in zip(columns, row)} for row in found]
    return columns, rows


def _tidy(value):
    """Money and counts as people write them: 2480, not 2480.0; 12.5 stays."""
    if isinstance(value, float):
        value = round(value, 2)
        return int(value) if value.is_integer() else value
    return value


def plain_answer(columns: list[str], rows: list[dict], labels: dict[str, str]) -> str:
    """When the model cannot word the answer (quota, network): the figures of a short result, as they are."""
    if not rows:
        return ""
    if len(rows) == 1:
        return ", ".join(f"{labels.get(c) or c.replace('_', ' ')}: {rows[0][c]}" for c in columns)
    return ""


def worked_out(columns: list[str], rows: list[dict]) -> str:
    """Totals, averages, highest and lowest of each number column, for the spoken answer."""
    if len(rows) < 2:
        return ""
    label = next((c for c in columns if not _numeric(rows, c)), None)
    parts = []
    for column in columns:
        if column == label or not _numeric(rows, column):
            continue
        values = [(r, float(r[column] or 0)) for r in rows]
        top, low = max(values, key=lambda v: v[1]), min(values, key=lambda v: v[1])
        name = lambda r: f" ({r[label]})" if label else ""  # noqa: E731
        parts.append(f"{column}: total {_tidy(sum(v for _, v in values))}, average {_tidy(sum(v for _, v in values) / len(values))}, "
                     f"highest {_tidy(top[1])}{name(top[0])}, lowest {_tidy(low[1])}{name(low[0])}, {len(rows)} rows")
    return "; ".join(parts)


# ---------------------------------------------------------------- the view on the screen
def _numeric(rows: list[dict], column: str) -> bool:
    values = [r.get(column) for r in rows if r.get(column) is not None]
    return bool(values) and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in values)


def build(question: str, title: str, sql: str, columns: list[str], rows: list[dict], shown: Presentation,
          answer: str = "") -> dict:
    """The screen, in the same shape as app.views, from rows the query returned. Figures are added up here."""
    names = {label.column: label.label for label in shown.labels if label.column in columns}
    series = [s for s in shown.series if s in columns and _numeric(rows, s)][:3]
    if not series:
        series = [c for c in columns if c != shown.x and _numeric(rows, c)][:1]
    x = shown.x if shown.x in columns else next((c for c in columns if c not in series), None)
    money = {c for c in shown.money if c in columns}
    kind = shown.chart
    stats: list[dict] = []
    if series:
        first = series[0]
        values = [float(r[first] or 0) for r in rows]
        is_money = first in money
        if len(rows) == 1:
            stats = [{"key": s, "label": names.get(s), "value": rows[0][s], "money": s in money} for s in series]
            if x and rows[0].get(x) is not None and kind != "number":
                stats.insert(0, {"key": x, "label": names.get(x), "value": rows[0][x], "money": False})
        else:
            best = max(rows, key=lambda r: float(r[first] or 0))
            stats = [{"key": "total", "value": round(sum(values), 2), "money": is_money},
                     {"key": "average", "value": round(sum(values) / len(values), 2), "money": is_money},
                     {"key": "highest", "value": best.get(x) if x else max(values), "money": not x and is_money},
                     {"key": "rows", "value": len(rows), "money": False}]
    drawable = series and x and len(rows) > 1 and kind not in ("number", "table")
    if kind == "pie" and len(rows) > 8:
        kind = "bar"
    timely = bool(x) and all(isinstance(r.get(x), str) and re.match(r"^\d{4}-\d{2}", r[x]) for r in rows if r.get(x))
    chart = None
    parts = [p for p in PARTS if p in (shown.parts or PARTS)] or list(PARTS)
    if kind == "number":
        parts = [p for p in parts if p != "chart"] or ["stats"]
    if drawable:
        sideways = shown.horizontal if shown.horizontal is not None else (not timely and len(rows) > 5)
        chart = {"type": {"stacked_bar": "bar"}.get(kind, kind), "x": x, "series": series,
                 "stacked": kind == "stacked_bar", "money": series[0] in money,
                 "horizontal": bool(sideways) and kind in ("bar", "stacked_bar"),
                 "color": shown.color, "data": rows[:60] if not timely else rows}
    elif "chart" in parts and len(parts) == 1:  # only a chart was wanted, but there is nothing to draw: show the rows
        parts = ["stats", "table"] if len(rows) == 1 else ["table"]
    return {
        "view": "analysis",
        "params": {"question": question[:400], "sql": sql[:3000],
                   "show": shown.model_dump_json(exclude={"answer"}, exclude_defaults=True)[:1500], "title": title[:80]},
        "subject": title or question[:80],
        "phone": "",
        "period": None,
        "stats": stats,
        "chart": chart,
        "columns": [{"key": c, "label": names.get(c), "money": c in money} for c in columns],
        "rows": rows,
        "answer": answer,
        "sql": sql,
        "parts": parts,
    }


def rebuild(session: Session, params: dict) -> dict:
    """A pinned analysis, run again on today's books (the same safe query)."""
    shown = Presentation.model_validate_json(params.get("show") or '{"chart": "table", "answer": ""}')
    columns, rows = run_sql(session, params.get("sql") or "")
    return build(params.get("question") or "", params.get("title") or "", params.get("sql") or "", columns, rows, shown)


# ---------------------------------------------------------------- the nodes
def _names(session: Session) -> str:
    """Exact spellings, so "Ramesh" in speech becomes WHERE name = 'Ramesh Kumar'. Never phone numbers."""
    groups = {
        "Customers": [c.name for c in session.exec(select(Customer)).all()],
        "Products (items.name exactly as written, never with the unit)":
            [i.name + (f" [also called {i.aliases}]" if i.aliases else "")
             for i in session.exec(select(Item).where(Item.active)).all()],
        "Vendors": [d.name for d in session.exec(select(Distributor)).all()],
        "Workers (users.name)": [u.name for u in session.exec(select(User)).all()],
    }
    return "\n".join(f"{k}: {', '.join(v[:400]) or 'none'}" for k, v in groups.items())


def names(state: AnalystState, config: RunnableConfig) -> dict:
    return {"names": _names(config["configurable"]["session"])}


def write_query(state: AnalystState, config: RunnableConfig) -> dict:
    model = chat_model(config["configurable"].get("key"))
    tries = state.get("tries", 0) + 1
    language = LANGUAGE.get(state.get("lang", "en"), "English")
    system = (f"You are the data analyst of a small Indian grocery shop. Today is {date.today():%A %Y-%m-%d}. "
              f"Write one SQLite query that answers the owner's question exactly.\n{SCHEMA}\n\n"
              f"Names in the shop (use these exact spellings, matching what the owner said even if misheard or "
              f"nicknamed):\n{state.get('names', '')}\n\n"
              "Rules: do exactly what the owner asked for: the rows they want (top N, only some names, only those "
              "who owe, a period), the order (highest or lowest first, by name, by date), the columns and the grouping "
              "(per day, week, month, product, customer, worker, payment mode). Give columns short English snake_case "
              "aliases; put the category or date column first; ROUND money to 2 places; unless told otherwise order "
              "by time ascending, else biggest first; for 'last N days', 'this month' and similar use the dates "
              "relative to today; leave out rows whose figure is 0 when listing who owes or what sold, unless asked; "
              "include days or months with no sales only if asked. Words about the look only (a pie, a line, a "
              "colour, only the chart) do not change the query. A question about something not in these records "
              f"(weather, news, advice without figures) is not answerable. Title in {language}.")
    asked = state["question"]
    if state.get("previous"):
        before = state["previous"]
        asked = (f"On the screen now: \"{before.get('question', '')}\", worked out with:\n{before.get('sql', '')}\n"
                 "If the owner's words below change or narrow that (another chart, fewer or more rows, another period, "
                 "one more column, a different order), write the query for the changed request, starting from this "
                 "one. If they ask something new, ignore it.\n\nThe owner says: " + asked)
    if state.get("problem"):
        asked += (f"\n\nYour last query was:\n{state['query'].sql}\nIt did not work: {state['problem']}\n"
                  "Write a corrected query.")
    query = model.with_structured_output(Query).invoke([SystemMessage(system), HumanMessage(asked)])
    return {"query": query or Query(answerable=False, reason="No answer."), "tries": tries, "problem": ""}


def run_query(state: AnalystState, config: RunnableConfig) -> dict:
    query = state["query"]
    if not query.answerable:
        return {"problem": "", "rows": [], "columns": []}
    try:
        columns, rows = run_sql(config["configurable"]["session"], query.sql)
    except (Refused, sqlite3.Error) as error:
        return {"problem": str(error)[:300], "rows": [], "columns": []}
    if not rows and state.get("tries", 0) < 2:
        return {"problem": "it returned no rows. Check the names and dates against the shop's records; if there "
                           "really is nothing, write the same query again.", "rows": [], "columns": columns}
    return {"rows": rows, "columns": columns, "problem": ""}


def present(state: AnalystState, config: RunnableConfig) -> dict:
    query, rows, columns = state["query"], state.get("rows", []), state.get("columns", [])
    model = chat_model(config["configurable"].get("key"))
    language = LANGUAGE.get(state.get("lang", "en"), "English")
    sample = json.dumps(rows[:40], ensure_ascii=False, default=str)
    system = ("You present figures from a shop's books. Choose how to show the rows and say the main point. "
              "The owner's own words about the look come first and must be followed exactly: a chart type (pie, "
              "line, area, bars, stacked bars, a table, one number), what to show (only the chart, only the table, "
              "only the totals), bars sideways or upright, a colour. Otherwise choose what fits the rows best. "
              f"Write labels and the answer in {language}. Use only numbers that are in the rows; if there are no "
              "rows, say there are no records for that.")
    asked = f"Question: {state['question']}\nColumns: {columns}\nRows ({len(rows)} in all, first 40): {sample}"
    figures = worked_out(columns, rows)
    if figures:  # added up here, so the answer never carries the model's own arithmetic
        asked += (f"\nAlready worked out (use these, never add up yourself; say only the one or two that answer the "
                  f"question, in plain words, never 'rows'): {figures}")
    if state.get("previous", {}).get("show"):
        asked = (f"It was shown before as {state['previous']['show']}. Keep that look unless the owner now asks for "
                 f"another.\n{asked}")
    try:
        shown = model.with_structured_output(Presentation).invoke([SystemMessage(system), HumanMessage(asked)])
    except Exception as error:  # the figures still show, with a plain table
        log.warning("analyst presentation failed: %s", type(error).__name__)
        shown = None
    shown = shown or Presentation(chart="number" if len(rows) == 1 else "table", answer="")
    answer = shown.answer or plain_answer(columns, rows, {label.column: label.label for label in shown.labels})
    return {"view": build(state["question"], query.title, query.sql, columns, rows, shown, answer)}


# ---------------------------------------------------------------- the edges
def after_write(state: AnalystState) -> str:
    return "run_query" if state["query"].answerable else END


def after_run(state: AnalystState) -> str:
    if state.get("problem") and state.get("tries", 0) < MAX_TRIES:
        return "write_query"
    return "present" if not state.get("problem") else END


def _graph():
    graph = StateGraph(AnalystState)
    graph.add_node("names", names)
    graph.add_node("write_query", write_query)
    graph.add_node("run_query", run_query)
    graph.add_node("present", present)
    graph.add_edge(START, "names")
    graph.add_edge("names", "write_query")
    graph.add_conditional_edges("write_query", after_write, ["run_query", END])
    graph.add_conditional_edges("run_query", after_run, ["write_query", "present", END])
    graph.add_edge("present", END)
    return graph.compile()


ANALYST = _graph()


def available(key: Optional[str]) -> bool:
    return chat_model(key) is not None


def run(session: Session, question: str, key: Optional[str] = None, lang: str = "en",
        previous: Optional[dict] = None) -> dict:
    """{"view": the screen or None, "say": the answer, "problem": why not}. Never raises for a bad question."""
    question = " ".join(question.split())[:400]
    if not question or not available(key):
        return {"view": None, "say": "", "problem": "no_model"}
    try:
        before = {k: str((previous or {}).get(k) or "")[:3000] for k in ("question", "sql", "show")}
        start = {"question": question, "lang": lang if lang in LANGUAGE else "en", "tries": 0}
        if before["sql"]:
            start["previous"] = before
        state = ANALYST.invoke(start,
                               {"configurable": {"session": session, "key": key}, "recursion_limit": 16})
    except Exception as error:  # quota, network: the caller falls back to the ready views
        log.warning("analyst failed: %s", type(error).__name__)
        return {"view": None, "say": "", "problem": "failed"}
    if state.get("view"):
        return {"view": state["view"], "say": state["view"].get("answer", ""), "problem": ""}
    query = state.get("query")
    if query and not query.answerable:
        return {"view": None, "say": "", "problem": query.reason or "not_about_the_shop"}
    return {"view": None, "say": "", "problem": state.get("problem") or "failed"}
