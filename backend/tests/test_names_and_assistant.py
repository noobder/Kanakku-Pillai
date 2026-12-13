"""Names shown in each language's script, and the assistant's name chosen by the owner (which also wakes it)."""

import pytest

from app import names, wake
from app.live import setup_message
from app.routers.parse import load_context

HINDI = {"Ramesh Kumar": "रमेश कुमार", "Gupta ji": "गुप्ता जी", "Sugar": "चीनी", "Aashirvaad Atta": "आशीर्वाद atta"}


def fake(kind, batch, key):
    return [names._Row(name=n, en=n, hi=HINDI.get(n, n + " (hi)"), ta=n + " (ta)") for n in batch]


def test_names_are_written_once_in_each_script_and_shown_in_the_chosen_language(client, monkeypatch):
    monkeypatch.setattr(names, "transliterate", fake)
    monkeypatch.setattr(names, "fill_soon", lambda key=None: None)  # filled below, not in a thread
    first = client.get("/names?lang=hi").json()
    assert first == {"forms": {}, "pending": True}

    added = names.fill()
    assert added > 0 and names.fill() == 0  # each name is written once
    hindi = client.get("/names?lang=hi").json()
    assert hindi["pending"] is False
    assert hindi["forms"]["Ramesh Kumar"] == "रमेश कुमार" and hindi["forms"]["Sugar"] == "चीनी"
    assert "Aashirvaad Atta" not in hindi["forms"]  # half in English: the stored name is shown instead
    assert client.get("/names?lang=en").json()["forms"] == {}  # stored names are already English
    # the stored records are untouched: matching, bills and WhatsApp keep using one name
    assert any(c["name"] == "Ramesh Kumar" for c in client.get("/customers").json())


def test_without_a_key_the_stored_names_are_shown(client):
    assert client.get("/names?lang=ta").json() == {"forms": {}, "pending": False}


def test_a_failed_model_call_leaves_the_stored_names(client, monkeypatch):
    def broken(kind, batch, key):
        raise RuntimeError("quota")

    monkeypatch.setattr(names, "transliterate", broken)
    with pytest.raises(RuntimeError):
        names.fill()
    assert client.get("/names?lang=hi").json()["forms"] == {}


def test_the_owner_names_the_assistant_and_it_introduces_itself_by_that_name(client, session):
    assert client.get("/shop").json()["bot_name"] == ""
    assert load_context(session).bot_name == "Kanakku Pillai"
    client.put("/shop", json={"owner_phone": "", "bot_name": "  Lakshmi  "})
    assert client.get("/shop").json()["bot_name"] == "Lakshmi"
    context = load_context(session)
    assert context.bot_name == "Lakshmi"
    text = setup_message(context, "hi-IN")["setup"]["systemInstruction"]["parts"][0]["text"]
    assert text.startswith("You are Lakshmi,") and "may also call you Kanakku" in text


@pytest.mark.parametrize("heard, rest", [
    ("Lakshmi, add 50 rupees to Ramesh.", "add 50 rupees to Ramesh"), ("Laxmi", ""), ("Hey Lakshmi", ""),
    ("Kanakku Pillai, show sales", "show sales"),  # the full default name still works
])
def test_the_chosen_name_wakes_it(heard, rest):
    assert wake.wake_in(heard, "Lakshmi Amma") == rest


@pytest.mark.parametrize("heard", ["Lucky", "Look at me", "Rakesh", "and then Lakshmi said",
                                   "Kanakku, show sales", "Kanakku paaru", "my kanakku Lakshmi"])
def test_other_words_do_not_wake_it(heard):
    """Once named, "kanakku" alone (Tamil for "accounts") no longer wakes it."""
    assert wake.wake_in(heard, "Lakshmi") is None


@pytest.mark.parametrize("heard, woke", [
    ("Hema", True), ("Hema, show sales", True), ("Hey Hema", True), ("Hemaa.", True),
    ("Hem", False), ("Emma", False), ("Him a minute", False), ("Hello, how are you", False), ("Hey man", False),
    ("Give it to Hema", False),
])
def test_a_short_name_wakes_it_only_when_said(heard, woke):
    assert (wake.wake_in(heard, "Hema") is not None) is woke


def test_the_default_name_adds_no_extra_word():
    assert wake.call_word("") == wake.call_word("Kanakku Pillai") == ""
    assert wake.call_word("Munna") == "munna"
    assert wake.wake_in("Munna bhai, Gupta ji ka balance", "Munna") == "bhai, Gupta ji ka balance"


def test_the_wake_endpoint_listens_for_the_owners_name(client, monkeypatch):
    monkeypatch.setenv("WAKE_WORD", "on")
    monkeypatch.setattr(wake, "_failed", None)
    asked = []
    monkeypatch.setattr(wake, "transcribe", lambda pcm, name="": asked.append(name) or "Lakshmi, today's sales")
    client.put("/shop", json={"owner_phone": "", "bot_name": "Lakshmi"})
    result = client.post("/wake", content=b"\x01\x00" * 16_000).json()
    assert result["woke"] is True and result["rest"] == "today's sales" and asked == ["Lakshmi"]
