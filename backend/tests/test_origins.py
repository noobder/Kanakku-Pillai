"""Each shop runs the app at its own address."""

from app.origins import LOCAL, app_origins


def test_the_shops_own_address_is_allowed(monkeypatch):
    monkeypatch.setenv("APP_ORIGINS", "https://lakshmi-stores.example.com/, https://192.168.1.5:5173")
    assert app_origins() == ["https://lakshmi-stores.example.com", "https://192.168.1.5:5173"]
    monkeypatch.delenv("APP_ORIGINS")
    assert app_origins() == LOCAL
