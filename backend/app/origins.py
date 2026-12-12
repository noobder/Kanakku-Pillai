"""The web addresses the app is served from. Each shop sets its own with APP_ORIGINS (comma separated),
for example APP_ORIGINS=https://shop.example.com; without it, the local addresses are used."""

import os

LOCAL = ["http://localhost:5173", "http://127.0.0.1:5173"]


def app_origins() -> list[str]:
    given = [o.strip().rstrip("/") for o in os.getenv("APP_ORIGINS", "").split(",") if o.strip()]
    return given or LOCAL
