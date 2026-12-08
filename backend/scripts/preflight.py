"""Run this before the demo. It checks the running app from end to end and saves nothing.

    cd backend
    .venv\\Scripts\\python scripts\\preflight.py            # asks for the Gemini key (not shown, not stored)

The key is also taken from GEMINI_API_KEY or backend/.env. With a key it holds a real
speech-to-speech exchange: a Windows voice says "Add five hundred rupees credit to Ramesh",
and Gemini must answer aloud and propose that action. It never confirms it.
"""

import asyncio
import base64
import getpass
import json
import os
import sys
import time
import urllib.request
from datetime import date
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.stdout.reconfigure(encoding="utf-8")

API = os.getenv("KP_API") or "http://127.0.0.1:8000"
APP = "http://127.0.0.1:5173"
results: list[bool] = []
TOKEN = [""]  # set after signing in


def report(ok: bool, name: str, advice: str = "") -> bool:
    results.append(ok)
    print(f"  {'PASS' if ok else 'FAIL'}  {name}" + ("" if ok or not advice else f"\n        -> {advice}"))
    return ok


def call(url: str, body: dict | None = None, headers: dict | None = None) -> bytes:
    request = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(),
                                     headers={"content-type": "application/json", "authorization": f"Bearer {TOKEN[0]}", **(headers or {})},
                                     method="GET" if body is None else "POST")
    with urllib.request.urlopen(request, timeout=15) as response:
        return response.read()


def check(name: str, test, advice: str) -> bool:
    try:
        return report(bool(test()), name, advice)
    except Exception as error:
        return report(False, name, f"{advice} ({type(error).__name__})")


async def speak_to_gemini(key: str) -> None:
    from try_gemini_live import read_pcm, synthesize
    from websockets.asyncio.client import connect

    pcm = read_pcm(synthesize("Add five hundred rupees credit to Ramesh")) + b"\x00" * 64_000
    proposal, audio, heard, said = None, 0, "", ""
    async with connect(API.replace("http", "ws") + "/live", origin=APP.replace("127.0.0.1", "localhost"),
                       max_size=None) as socket:
        started = time.perf_counter()
        await socket.send(json.dumps({"type": "start", "key": key, "language": "en-IN", "token": TOKEN[0]}))
        first = json.loads(await asyncio.wait_for(socket.recv(), 20))
        if not report(first.get("type") == "ready", "Gemini Live connects",
                      f"problem: {first.get('code')}. Check the key, quota and internet."):
            return
        print(f"        connected in {time.perf_counter() - started:.1f}s")
        for start in range(0, len(pcm), 3200):
            await socket.send(pcm[start:start + 3200])
            await asyncio.sleep(0.09)
        sent = time.perf_counter()
        reply_after = None
        try:
            while True:
                message = await asyncio.wait_for(socket.recv(), 20)
                if isinstance(message, bytes):
                    audio += len(message)
                    reply_after = reply_after or time.perf_counter() - sent
                    continue
                data = json.loads(message)
                if data["type"] == "transcript":
                    heard, said = (heard + data["text"], said) if data["who"] == "you" else (heard, said + data["text"])
                elif data["type"] == "proposal":
                    proposal = data["intent"]
                    await socket.send(json.dumps({"type": "result", "id": data["id"], "status": "needs_confirmation",
                                                  "message": "Add 500 rupees credit to Ramesh Kumar?"}))
                elif data["type"] == "turn_complete" and proposal and audio:
                    break
                elif data["type"] == "error":
                    break
        except asyncio.TimeoutError:
            pass
        await socket.send(json.dumps({"type": "stop"}))
    print(f"        heard: {heard.strip()!r}\n        said : {said.strip()!r}")
    ok = bool(proposal and proposal["type"] == "add_credit" and proposal["customer"] == "Ramesh Kumar"
              and proposal["amount"] == 500)
    got = f"got {proposal and (proposal['type'], proposal['customer'], proposal['amount'])}"
    report(ok, "Gemini understood the spoken command", got + ". Try again; if it repeats, use the simple mic.")
    report(audio > 0, "Gemini answered aloud", "no audio came back")
    if reply_after:
        print(f"        first sound after {reply_after:.1f}s")


def sign_in() -> bool:
    """The app is private, so the check needs an account (nothing is stored)."""
    username = os.getenv("KP_USERNAME") or (input("  Your username: ") if sys.stdin.isatty() else "")
    password = os.getenv("KP_PASSWORD") or (getpass.getpass("  Your password (hidden): ") if sys.stdin.isatty() else "")
    try:
        TOKEN[0] = json.loads(call(f"{API}/auth/login", {"username": username, "password": password}))["token"]
    except Exception:
        return report(False, "sign in", "Create the master admin in the app first, then use that username.")
    return report(True, "sign in")


def main() -> int:
    from dotenv import load_dotenv

    load_dotenv(BACKEND / ".env")
    print("\nApp")
    up = check("backend is running", lambda: json.loads(call(f"{API}/health"))["ok"],
               "Open Docker Desktop, then run: docker compose up -d")
    check("web app is served", lambda: b"Kanakku Pillai" in call(APP), "docker compose up -d --build")
    if up and sign_in():
        check("commands are understood offline",
              lambda: json.loads(call(f"{API}/parse", {"text": "Ramesh ka 5 udhaar likho"}))["type"] == "add_credit",
              "see: docker compose logs backend")
        check("Excel download works", lambda: call(f"{API}/export/customers.xlsx")[:2] == b"PK",
              "see: docker compose logs backend")
        summary = json.loads(call(f"{API}/summary/today"))
        report(summary["total_sales"] > 0, "today's numbers are not empty",
               f"Nothing recorded on {date.today():%d %b}. For a fresh demo, enable the reset (README) and reset.")

    print("\nGemini")
    key = os.getenv("GEMINI_API_KEY", "").strip()
    if not key and sys.stdin.isatty():
        key = getpass.getpass("  Paste the Gemini key (hidden; Enter to skip): ").strip()
    if not key:
        report(False, "a Gemini key is available", "Paste one when asked, or put GEMINI_API_KEY in backend/.env")
    elif up and TOKEN[0]:
        check_result = json.loads(call(f"{API}/gemini/check", {}, {"X-Gemini-Key": key}))
        report(check_result["ok"], "typed commands: key accepted", f"problem: {check_result['error']}")
        try:
            asyncio.run(speak_to_gemini(key))
        except Exception as error:
            report(False, "speech-to-speech exchange", f"{type(error).__name__}")

    failed = results.count(False)
    print(f"\n{'READY' if not failed else f'{failed} CHECK(S) FAILED'}\n")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
