"""'Kanakku' heard by the backend's own recogniser: the word check, the endpoint, and words said with it."""

import pytest

from app import wake
from tests.test_board_and_messages import anonymous  # noqa: F401  (fixture)
from tests.test_live import TOKEN, gemini, next_json, opened, start  # noqa: F401  (fixtures)


@pytest.fixture(autouse=True)
def signed_in(client):
    TOKEN[0] = client.token


@pytest.mark.parametrize("heard, rest", [
    ("Kanakku", ""), ("Kanaku.", ""), ("Kainakku", ""), ("Kannakku!", ""), ("Hello Kanakku", ""),
    ("Kanako, add 50 rupees to Ramesh.", "add 50 rupees to Ramesh"),
    ("கணக்கு", ""),
])
def test_ways_the_word_is_written_down(heard, rest):
    assert wake.wake_in(heard) == rest


@pytest.mark.parametrize("heard", ["Kanaka", "Kanai Kom.", "Kanakum.", "Kanana Kaku", "Banana", "counting.", "Rakesh",
                                   "", "Thank you", "and then I told my kanakku"])
def test_other_words_are_not_the_wake_word(heard):
    assert wake.wake_in(heard) is None


def test_the_endpoint_writes_down_a_burst_and_says_if_it_was_the_word(client, monkeypatch):
    monkeypatch.setenv("WAKE_WORD", "on")
    monkeypatch.setattr(wake, "_failed", None)
    monkeypatch.setattr(wake, "transcribe", lambda pcm, name="": "Kanakku, show monthly sales.")
    burst = b"\x01\x00" * 16_000  # one second
    assert client.post("/wake", content=burst).json() == {"woke": True, "heard": "Kanakku, show monthly sales.",
                                                          "rest": "show monthly sales"}
    monkeypatch.setattr(wake, "transcribe", lambda pcm, name="": "Two kilo sugar")
    assert client.post("/wake", content=burst).json()["woke"] is False
    assert client.post("/wake", content=b"\x00\x00" * 100).status_code == 400  # too short
    assert client.post("/wake", content=b"\x00" * 400_000).status_code == 400  # a conversation, not a word


def test_signed_in_only_and_says_when_it_is_unavailable(client, anonymous, monkeypatch):
    assert anonymous.post("/wake", content=b"\x00" * 32_000).status_code == 401
    monkeypatch.setenv("WAKE_WORD", "on")
    monkeypatch.setattr(wake, "_failed", "ImportError")
    assert client.post("/wake", content=b"\x00" * 32_000).status_code == 503
    assert client.get("/health").json()["wake_word"] is False


def test_words_said_with_the_wake_word_reach_gemini(client, gemini):
    fake = gemini()
    with opened(client) as socket:
        start(socket)
        socket.send_json({"type": "said", "text": "add 50 rupees to Ramesh"})
        assert fake.got("realtimeInput")["text"] == "add 50 rupees to Ramesh"
