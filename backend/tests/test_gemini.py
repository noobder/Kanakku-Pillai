"""The Gemini parser with the network mocked. The real API is never called."""

import json

import httpx
import pytest

from app.parser import gemini_parser

KEY = "test-gemini-key-123456"


def answer(**overrides):
    data = {"type": "add_credit", "customer": "Ramesh", "item": None, "qty": None, "unit": None,
            "amount": 200, "items": [], "confidence": 0.95, "reply": None, **overrides}
    return httpx.Response(200, json={"status": "completed", "steps": [
        {"type": "thought"},
        {"type": "model_output", "content": [{"type": "text", "text": json.dumps(data)}]},
    ]})


@pytest.fixture()
def gemini(monkeypatch):
    seen: list[httpx.Request] = []

    def install(handler):
        def record(request):
            seen.append(request)
            return handler(request)

        monkeypatch.setattr(gemini_parser, "_client",
                            lambda: httpx.Client(transport=httpx.MockTransport(record)))
        return seen

    return install


def parse(client, text="Ramesh took things, put 200 on his tab", key=KEY):
    headers = {"X-Gemini-Key": key} if key else {}
    return client.post("/parse", json={"text": text, "language": "en-IN"}, headers=headers).json()


def test_meaning_comes_from_gemini_and_names_are_matched_to_khatas(client, gemini, monkeypatch):
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    seen = gemini(lambda _: answer())
    body = parse(client)
    assert (body["parser"], body["type"], body["customer"], body["amount"]) == ("llm", "add_credit", "Ramesh Kumar", 200)
    assert body["customer_id"] and body["llm_error"] is None

    request = seen[0]
    sent = json.loads(request.content)
    assert str(request.url) == "https://generativelanguage.googleapis.com/v1beta/interactions"
    assert request.headers["x-goog-api-key"] == KEY
    assert sent["model"] == "gemini-3.5-flash-lite" and sent["store"] is False
    assert sent["response_format"]["mime_type"] == "application/json"
    assert "Sunita Verma" in sent["system_instruction"] and "Pinku ki mummy" in sent["system_instruction"]
    assert "put 200 on his tab" in sent["input"] and "en-IN" in sent["input"]
    assert KEY not in request.content.decode()


def test_a_similar_name_from_gemini_does_not_reach_another_khata(client, gemini):
    gemini(lambda _: answer(customer="Rakesh"))
    body = parse(client)
    assert (body["customer"], body["customer_id"]) == ("Rakesh", None)


@pytest.mark.parametrize("overrides,expected", [
    ({"confidence": 0.3}, ("unknown", None)),
    ({"amount": -5}, ("add_credit", None)),
    ({"amount": 9_999_999}, ("add_credit", None)),
])
def test_guard_rails(client, gemini, overrides, expected):
    gemini(lambda _: answer(**overrides))
    body = parse(client)
    assert (body["type"], body["amount"]) == expected


def test_gemini_unknown_is_respected_not_overruled_by_rules(client, gemini):
    gemini(lambda _: answer(type="unknown", customer=None, amount=None))
    assert parse(client, "Ramesh ne 200 diye")["type"] == "unknown"


def test_order_lines_and_grams(client, gemini):
    gemini(lambda _: answer(type="place_order", customer=None, amount=None, items=[
        {"item": "Sugar", "qty": 500, "unit": "g"}, {"item": "Parle-G", "qty": 2, "unit": "case"}]))
    lines = parse(client)["items"]
    assert [(line["item"], line["qty"], line["unit"]) for line in lines] == [("Sugar", 0.5, "kg"), ("Parle-G", 2, "case")]


def timeout(request):
    raise httpx.ReadTimeout("slow", request=request)


@pytest.mark.parametrize("handler,code", [
    (lambda _: httpx.Response(401, json={"error": {"code": "authentication", "message": "bad"}}), "bad_key"),
    (lambda _: httpx.Response(400, json={"error": {"code": 400, "message": "API key not valid."}}), "bad_key"),
    # exactly what Google returned for an invalid key on 2026-11-29: a list
    (lambda _: httpx.Response(400, json=[{"error": {"code": 400, "status": "INVALID_ARGUMENT",
                                                    "message": "API key not valid. Please pass a valid API key."}}]),
     "bad_key"),
    (lambda _: httpx.Response(429, json={"error": {"code": "quota_exceeded"}}), "quota"),
    (lambda _: httpx.Response(404, json={"error": {"code": "model_not_found"}}), "model"),
    (lambda _: httpx.Response(503, text="<html>"), "unavailable"),
    (lambda _: httpx.Response(200, json={"status": "incomplete", "steps": []}), "bad_reply"),
    (lambda _: httpx.Response(200, text="not json"), "bad_reply"),
    (lambda _: httpx.Response(200, json={"steps": [{"type": "model_output",
                                                    "content": [{"type": "text", "text": '{"type":"dance"}'}]}]}), "bad_reply"),
    (timeout, "unavailable"),
], ids=["401", "400-key", "400-key-list", "quota", "model", "503", "incomplete", "not-json", "bad-intent", "timeout"])
def test_failures_fall_back_to_rules_and_say_why(client, gemini, handler, code):
    gemini(handler)
    body = parse(client, "Ramesh ne 200 diye")
    assert (body["parser"], body["type"], body["amount"], body["llm_error"]) == ("rules", "record_payment", 200, code)
    check = client.post("/gemini/check", headers={"X-Gemini-Key": KEY}).json()
    assert check == {"ok": False, "error": code}


def test_key_check_succeeds_without_sending_shop_data(client, gemini):
    seen = gemini(lambda _: answer(type="confirm", customer=None, amount=None))
    assert client.post("/gemini/check", headers={"X-Gemini-Key": KEY}).json() == {"ok": True, "error": None}
    sent = seen[0].content.decode()
    assert "Ramesh Kumar" not in sent and "Pinku" not in sent and "Aashirvaad" not in sent


def test_without_a_key_nothing_is_sent(client, monkeypatch):
    monkeypatch.setattr(gemini_parser, "_client", lambda: pytest.fail("must not call Gemini"))
    body = parse(client, "Ramesh ne 200 diye", key=None)
    assert (body["parser"], body["llm_error"]) == ("rules", None)
    assert client.post("/gemini/check").json() == {"ok": False, "error": "bad_key"}


def test_a_malformed_key_is_not_sent(client, monkeypatch):
    monkeypatch.setattr(gemini_parser, "_client", lambda: pytest.fail("must not call Gemini"))
    assert parse(client, "Ramesh ne 200 diye", key="short")["llm_error"] == "bad_key"


def test_server_key_from_env_is_used_when_the_page_sends_none(client, gemini, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "server-side-key-123456")
    seen = gemini(lambda _: answer())
    assert parse(client, key=None)["parser"] == "llm"
    assert seen[0].headers["x-goog-api-key"] == "server-side-key-123456"
    assert client.get("/health").json()["gemini_server_key"] is True


def text_reply(text):
    return httpx.Response(200, json={"status": "completed", "steps": [
        {"type": "model_output", "content": [{"type": "text", "text": text}]}]})


def test_a_question_is_answered_from_the_shop_figures(client, gemini):
    def respond(request):
        if "response_format" in json.loads(request.content):
            return answer(type="question", customer=None, amount=None)
        return text_reply(" Sunita Verma owes the most, 2480 rupees. ")

    seen = gemini(respond)
    body = parse(client, "who owes me the most?")
    assert (body["type"], body["parser"]) == ("question", "llm")
    assert body["reply"] == "Sunita Verma owes the most, 2480 rupees."
    first, second = (json.loads(r.content) for r in seen)
    assert "owes_rupees" not in first["system_instruction"]  # figures only go out for a question
    assert '"owes_rupees": 2480' in second["system_instruction"] and "price_rupees" in second["system_instruction"]
    assert "919888800002" not in second["system_instruction"]  # no phone numbers
    assert "English" in second["system_instruction"] and "response_format" not in second


def test_an_unclear_command_gets_the_ai_reply(client, gemini):
    gemini(lambda _: answer(type="unknown", customer="Ramesh", amount=None, reply="How much should I add for Ramesh?"))
    body = parse(client, "Ramesh udhaar maybe")
    assert (body["type"], body["reply"]) == ("unknown", "How much should I add for Ramesh?")


def test_earlier_words_are_sent_so_follow_ups_make_sense(client, gemini):
    seen = gemini(lambda _: answer())
    client.post("/parse", headers={"X-Gemini-Key": KEY}, json={
        "text": "200", "language": "en-IN",
        "history": [{"said": "add credit to Ramesh", "replied": "How many rupees?"}]})
    sent = json.loads(seen[0].content)["input"]
    assert "add credit to Ramesh" in sent and "How many rupees?" in sent and sent.endswith("Owner said: 200")


def test_add_customer_intent(client, gemini):
    gemini(lambda _: answer(type="add_customer", customer="Meena Kumari", amount=None))
    body = parse(client, "add new customer Meena Kumari")
    assert (body["type"], body["customer"], body["customer_id"]) == ("add_customer", "Meena Kumari", None)
    assert len(client.get("/customers").json()) == 8  # nothing saved until confirmed


def test_a_failed_answer_falls_back_cleanly(client, gemini):
    def respond(request):
        if "response_format" in json.loads(request.content):
            return answer(type="question", customer=None, amount=None)
        return httpx.Response(429, json={"error": {"code": "quota_exceeded"}})

    gemini(respond)
    body = parse(client, "who owes me the most?")
    assert (body["parser"], body["llm_error"], body["reply"]) == ("rules", "quota", None)


@pytest.mark.parametrize("busy,models", [
    (1, ["gemini-3.5-flash-lite"] * 2),
    (2, ["gemini-3.5-flash-lite", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]),
])
def test_a_busy_google_is_retried_then_the_backup_model(client, gemini, monkeypatch, busy, models):
    monkeypatch.setattr(gemini_parser, "RETRY_PAUSE", 0)
    replies = [httpx.Response(503, json={"error": {"code": "service_unavailable"}})] * busy + [answer()]
    seen = gemini(lambda _: replies.pop(0))
    body = parse(client)
    assert (body["parser"], body["llm_error"]) == ("llm", None)
    assert [json.loads(r.content)["model"] for r in seen] == models


def test_a_wrong_key_is_not_retried(client, gemini):
    seen = gemini(lambda _: httpx.Response(401, json={"error": {"code": "authentication"}}))
    parse(client)
    assert len(seen) == 1
