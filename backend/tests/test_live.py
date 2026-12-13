"""The speech-to-speech relay against a stand-in for Gemini. Google is never contacted."""

import asyncio
import json
import queue
import threading

import pytest
from starlette.websockets import WebSocketDisconnect
from websockets.asyncio.server import serve

from app.live import said_yes, to_intent

KEY = "test-gemini-key-123456"
TOKEN = [""]


@pytest.fixture(autouse=True)
def signed_in(client):
    TOKEN[0] = client.token


class FakeGemini:
    """A real WebSocket server on another thread that speaks the Live protocol."""

    def __init__(self, refuse: str | None = None):
        self.received: queue.Queue = queue.Queue()
        self.refuse = refuse
        self.key = None
        ready = threading.Event()

        async def handle(socket):
            self.socket = socket
            self.key = socket.request.headers.get("x-goog-api-key")
            setup = json.loads(await socket.recv())
            self.received.put(setup)
            if self.refuse:
                await socket.close(1007, self.refuse)
                return
            await socket.send(json.dumps({"setupComplete": {}}))
            async for message in socket:
                self.received.put(json.loads(message))

        async def main():
            self.loop = asyncio.get_running_loop()
            self.stop = asyncio.Event()
            async with serve(handle, "127.0.0.1", 0) as server:
                self.url = f"ws://127.0.0.1:{server.sockets[0].getsockname()[1]}"
                ready.set()
                await self.stop.wait()

        self.thread = threading.Thread(target=lambda: asyncio.run(main()), daemon=True)
        self.thread.start()
        ready.wait(5)

    def send(self, message: dict):
        asyncio.run_coroutine_threadsafe(self.socket.send(json.dumps(message)), self.loop).result(5)

    def call(self, name, call_id="c1", **args):
        self.send({"toolCall": {"functionCalls": [{"id": call_id, "name": name, "args": args}]}})

    def says(self, text):
        self.send({"serverContent": {"inputTranscription": {"text": text}}})

    def got(self, key):
        """The next message of this kind that our backend sent."""
        while True:
            message = self.received.get(timeout=8)
            if key in message:
                return message[key]

    def response(self):
        return self.got("toolResponse")["functionResponses"][0]["response"]

    def close(self):
        self.loop.call_soon_threadsafe(self.stop.set)


@pytest.fixture()
def gemini(monkeypatch):
    made = []

    def start(**options):
        fake = FakeGemini(**options)
        made.append(fake)
        monkeypatch.setenv("GEMINI_LIVE_URL", fake.url)
        return fake

    yield start
    for fake in made:
        fake.close()


def next_json(socket, kind):
    while True:
        message = socket.receive()
        if message.get("text"):
            data = json.loads(message["text"])
            if data["type"] == kind:
                return data


def opened(client, language="en-IN"):
    socket = client.websocket_connect("/live", headers={"origin": "http://localhost:5173"})
    return socket


def start(socket, language="en-IN"):
    socket.send_json({"type": "start", "key": KEY, "language": language, "token": TOKEN[0]})
    assert next_json(socket, "ready")


def propose(socket, fake, call_id="c1", **args):
    """Gemini proposes; the app shows its card and reports back."""
    fake.call("shop_action", call_id, **(args or {"type": "add_credit", "customer": "Ramesh", "amount": 520}))
    proposal = next_json(socket, "proposal")
    socket.send_json({"type": "result", "id": proposal["id"], "status": "needs_confirmation",
                      "message": "Add 520 rupees credit to Ramesh Kumar?"})
    assert fake.response()["status"] == "needs_confirmation"
    return proposal


def test_setup_audio_and_transcripts(client, gemini):
    fake = gemini()
    with opened(client) as socket:
        start(socket, "ta-IN")
        setup = fake.got("setup")
        assert fake.key == KEY
        assert setup["model"] == "models/gemini-3.8-live"
        assert setup["generationConfig"]["responseModalities"] == ["AUDIO"]
        assert setup["generationConfig"]["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"] == "Puck"
        instructions = setup["systemInstruction"]["parts"][0]["text"]
        assert "Tamil" in instructions and "Ramesh Kumar" in instructions
        assert "919888800001" not in instructions and "2480" not in instructions  # no phones or balances up front
        names = [f["name"] for f in setup["tools"][0]["functionDeclarations"]]
        assert names == ["shop_action", "correct_card", "confirm_action", "cancel_action", "report", "get_news", "recall", "show_on_screen", "app_help", "get_shop_data"]

        socket.send_bytes(b"\x01\x00" * 800)
        audio = fake.got("realtimeInput")["audio"]
        assert audio["mimeType"] == "audio/pcm;rate=16000" and audio["data"]

        fake.send({"serverContent": {"modelTurn": {"parts": [{"inlineData": {"data": "AAAAAA=="}}]},
                                     "outputTranscription": {"text": "வணக்கம்"}}})
        assert next_json(socket, "transcript") == {"type": "transcript", "who": "ai", "text": "வணக்கம்"}
        assert socket.receive_bytes() == b"\x00\x00\x00\x00"


def test_a_proposal_is_checked_like_typed_commands(client, gemini):
    fake = gemini()
    with opened(client) as socket:
        start(socket)
        proposal = propose(socket, fake)
        assert (proposal["intent"]["customer"], proposal["intent"]["amount"]) == ("Ramesh Kumar", 520)
        assert proposal["intent"]["customer_id"]
        similar = propose(socket, fake, "c2", type="record_payment", customer="Rakesh", amount=200)
        assert (similar["intent"]["customer"], similar["intent"]["customer_id"]) == ("Rakesh", None)
    assert len(client.get("/customers/1/transactions").json()) == 3  # nothing saved by proposing


@pytest.mark.parametrize("words", ["yes", "haan kar do", "ஆமா", "हाँ", "okay save it"])
def test_confirm_works_after_the_owner_says_yes(client, gemini, words):
    fake = gemini()
    with opened(client) as socket:
        start(socket)
        proposal = propose(socket, fake)
        fake.says(words)
        fake.call("confirm_action", "c9")
        confirm = next_json(socket, "confirm")
        assert confirm["id"] == proposal["id"]
        socket.send_json({"type": "result", "id": confirm["call"], "status": "saved", "message": "Done."})
        assert fake.response() == {"status": "saved", "message": "Done."}
        # one yes saves once
        fake.call("confirm_action", "c10")
        assert fake.response()["status"] == "failed"


@pytest.mark.parametrize("words", ["", "no", "wait, that is wrong", "மாட்டேன் இல்லை", "yes no not that", "Ramesh"])
def test_gemini_cannot_confirm_without_a_clear_yes(client, gemini, monkeypatch, words):
    monkeypatch.setattr("app.live.TRANSCRIPT_WAIT", 0.3)
    fake = gemini()
    with opened(client) as socket:
        start(socket)
        propose(socket, fake)
        if words:
            fake.says(words)
        fake.call("confirm_action", "c9")
        assert fake.response()["status"] == "not_confirmed"


def test_a_yes_said_before_the_card_does_not_count(client, gemini, monkeypatch):
    monkeypatch.setattr("app.live.TRANSCRIPT_WAIT", 0.3)
    fake = gemini()
    with opened(client) as socket:
        start(socket)
        fake.says("yes add 520 to Ramesh")
        next_json(socket, "transcript")
        propose(socket, fake)
        fake.call("confirm_action", "c9")
        assert fake.response()["status"] == "not_confirmed"


def test_a_yes_heard_while_gemini_is_speaking_does_not_count(client, gemini, monkeypatch):
    """Its own "...say yes to save" can come back through the microphone; after it stops, a real yes counts."""
    monkeypatch.setattr("app.live.TRANSCRIPT_WAIT", 0.3)
    fake = gemini()
    with opened(client) as socket:
        start(socket)
        propose(socket, fake)
        fake.send({"serverContent": {"outputTranscription": {"text": "Shall I save it? Say yes"}}})
        fake.says("yes")  # the speaker's echo
        next_json(socket, "transcript")
        fake.call("confirm_action", "c9")
        assert fake.response()["status"] == "not_confirmed"
        fake.send({"serverContent": {"interrupted": True}})  # the owner talked over it
        fake.says("yes")
        fake.call("confirm_action", "c10")
        assert next_json(socket, "confirm")["call"] == "c10"


def test_tapping_the_button_clears_the_pending_action(client, gemini):
    fake = gemini()
    with opened(client) as socket:
        start(socket)
        propose(socket, fake)
        socket.send_json({"type": "decided", "message": "The owner tapped Confirm. Saved."})
        assert "tapped Confirm" in fake.got("realtimeInput")["text"]
        fake.says("yes")
        fake.call("confirm_action", "c9")
        assert fake.response()["status"] == "failed"


def test_cancel_and_shop_data(client, gemini):
    fake = gemini()
    with opened(client) as socket:
        start(socket)
        proposal = propose(socket, fake)
        fake.call("cancel_action", "c3")
        assert next_json(socket, "cancel")["id"] == proposal["id"]
        assert fake.response()["status"] == "cancelled"
        fake.call("get_shop_data", "c4")
        data = fake.response()
        assert data["customers"][0] == {**data["customers"][0], "name": "Sunita Verma", "owes_rupees": 2480}
        assert "919888800002" not in json.dumps(data)


@pytest.mark.parametrize("reason,code", [
    ("API key not valid. Please pass a valid API key.", "bad_key"),
    ("You exceeded your current quota", "quota"),
    ("models/gemini-x is not found", "model"),
    ("Internal error", "unavailable"),
])
def test_failures_are_reported_by_code(client, gemini, reason, code):
    gemini(refuse=reason)
    with opened(client) as socket:
        socket.send_json({"type": "start", "key": KEY, "token": TOKEN[0]})
        assert next_json(socket, "error")["code"] == code


def test_unreachable_google_and_missing_key(client, monkeypatch):
    monkeypatch.setenv("GEMINI_LIVE_URL", "ws://127.0.0.1:1")
    with opened(client) as socket:
        socket.send_json({"type": "start", "key": KEY, "token": TOKEN[0]})
        assert next_json(socket, "error")["code"] == "unavailable"
    with opened(client) as socket:
        socket.send_json({"type": "start", "key": "", "token": TOKEN[0]})
        assert next_json(socket, "error")["code"] == "bad_key"


def test_other_websites_cannot_open_a_conversation(client):
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/live", headers={"origin": "https://evil.example"}) as socket:
            socket.receive_json()


@pytest.mark.parametrize("args", [
    {"type": "delete_everything"}, {}, {"type": "add_credit", "customer": "Ramesh", "amount": -5},
    {"type": "add_credit", "customer": 42, "amount": "lots"},
])
def test_bad_proposals_never_carry_money(context, args):
    intent = to_intent(args, context)
    assert intent is None or intent.amount is None


@pytest.mark.parametrize("text,yes", [
    ("yes", True), ("Yes.", True), ("haan ji", True), ("சரி", True), ("ठीक है", True),
    ("no", False), ("nahi", False), ("don't", False), ("வேண்டாம்", False), ("", False), ("five hundred", False),
])
def test_said_yes(text, yes):
    assert said_yes(text) is yes


def test_a_conversation_needs_a_signed_in_user(client):
    with pytest.raises(WebSocketDisconnect):
        with opened(client) as socket:
            socket.send_json({"type": "start", "key": KEY, "token": "wrong"})
            socket.receive_json()


def test_screens_are_known_by_the_names_people_use():
    from app.live import to_intent
    from app.parser.base import ShopContext, page_id

    assert [page_id(n) for n in ("products", "Orders page", "credit", "accounts", "settings", "dashboard", "garden")] == \
        ["stock", "order", "udhaar", "hisaab", "shabd", "dashboard", None]
    assert to_intent({"type": "open_page", "page": "products"}, ShopContext([], [])).page == "stock"


def test_spoken_numbers_are_written_as_digits():
    from app.spoken_numbers import with_digits

    said = "மொத்தம் முப்பத்தைந்தாயிரத்து எழுநூற்று அறுபத்து மூன்று ரூபாய், கடன் பதினோராயிரத்து ஐநூற்று எண்பத்தேழு"
    assert with_digits(said) == "மொத்தம் 35,763 ரூபாய், கடன் 11,587"
    assert with_digits("पैंतीस हज़ार सात सौ तिरसठ रुपये") == "35,763 रुपये"
    assert with_digits("one lakh twenty three thousand rupees") == "1,23,000 rupees"
    assert with_digits("I can do it for one customer, tera naam") == "I can do it for one customer, tera naam"


def test_the_owner_side_shop_data_has_alerts(session):
    from app.snapshot import shop_snapshot

    assert "dashboard_alerts" in shop_snapshot(session) and "dashboard_alerts" not in shop_snapshot(session, full=False)


def test_yes_upi_confirms_and_tells_the_card_how_it_was_paid(client, gemini):
    fake = gemini()
    with opened(client) as socket:
        start(socket)
        propose(socket, fake)
        fake.says("UPI")  # naming the payment on a "cash or UPI?" card is the yes
        fake.call("confirm_action", "c9", mode="upi")
        confirm = next_json(socket, "confirm")
        assert confirm["mode"] == "upi"
        socket.send_json({"type": "result", "id": confirm["call"], "status": "saved", "message": "Done."})
        assert fake.response()["status"] == "saved"


def test_online_orders_team_requests_and_restock_can_be_proposed_by_voice(context):
    accept = to_intent({"type": "online_order", "step": "accept", "order_no": 12}, context)
    assert (accept.type, accept.step, accept.order_no) == ("online_order", "accept", 12)
    hand = to_intent({"type": "online_order", "step": "hand_over", "customer": "Ramesh Kumar", "mode": "credit"}, context)
    assert (hand.step, hand.mode, hand.customer_id is not None) == ("hand_over", "credit", True)
    everyone = to_intent({"type": "online_order", "step": "accept", "customer": "sab"}, context)
    assert everyone.customer == "all" and everyone.customer_id is None
    join = to_intent({"type": "team_request", "step": "approve_worker", "customer": "Ravi"}, context)
    assert (join.step, join.customer, join.customer_id) == ("approve_worker", "Ravi", None)
    restock = to_intent({"type": "restock", "step": "received", "order_no": 3}, context)
    assert (restock.step, restock.order_no) == ("received", 3)
    wrong = to_intent({"type": "restock", "step": "hand_over"}, context)  # a step of another kind is dropped
    assert wrong.step is None
