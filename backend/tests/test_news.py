"""Google News headlines, with the network mocked."""

import httpx
import pytest

from app import news

FEED = """<rss><channel><item><title>Sugar prices fall - The Daily</title><source url="x">The Daily</source>
<pubDate>Tue, 08 Dec 2026 05:00:00 GMT</pubDate></item></channel></rss>"""


@pytest.fixture()
def feed(monkeypatch):
    seen = []

    def install(response):
        def handler(request):
            seen.append(request)
            return response

        news._cache.clear()
        monkeypatch.setattr(news, "_client", lambda: httpx.Client(transport=httpx.MockTransport(handler)))
        return seen

    yield install
    news._cache.clear()


def test_headlines_come_with_their_source_in_the_chosen_language(feed):
    seen = feed(httpx.Response(200, text=FEED))
    found = news.headlines("sugar prices", "ta-IN")
    assert found == [{"headline": "Sugar prices fall", "source": "The Daily", "published": "Tue, 08 Dec 2026 05:00:00 GMT"}]
    assert seen[0].url.path == "/rss/search" and seen[0].url.params["ceid"] == "IN:ta"
    news.headlines("sugar prices", "ta-IN")
    assert len(seen) == 1  # cached


@pytest.mark.parametrize("response", [httpx.Response(503), httpx.Response(200, text="not xml")])
def test_a_broken_feed_is_reported_not_raised(feed, response):
    feed(response)
    assert "error" in news.news_for_ai("", "en-IN")


def test_news_questions_and_topics():
    assert all(news.ASKS_NEWS.search(q) for q in ["what is the news today", "आज की खबर", "இன்றைய செய்தி"])
    assert not news.ASKS_NEWS.search("who owes me the most")
    assert news.topic_of("Any news about onion prices?") == "onion prices"
    assert news.topic_of("what is the news today") == ""
