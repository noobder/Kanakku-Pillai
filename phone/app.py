"""A simulated customer phone, running as its own machine (container) with its own network address.

It does three jobs, so a demo needs no real phone and no SMS account:
  * SMS gateway: the shop's backend hands it every SMS (SMS_SIMULATOR_URL=http://phone:8090/sms). The phone shows
    the ones sent to its own number; the gateway log beside it shows all of them.
  * Phone screen: a phone you click on, with Scan QR, Messages and the shop's ordering page.
  * Network: the ordering page is loaded through this machine, and its API calls go from this machine's address
    straight to the shop's backend, the way a customer's phone reaches the shop over the internet.

Only for demos and tests. Messages are kept in memory (the last 500) and vanish when it restarts.
"""

import itertools
import os
import socket
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

import asyncio

import httpx
import websockets
from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BACKEND = os.getenv("BACKEND_URL", "http://backend:8000").rstrip("/")
FRONTEND = os.getenv("FRONTEND_URL", "http://frontend:80").rstrip("/")
STATIC = Path(__file__).parent / "static"
KEEP = 500

client = httpx.AsyncClient(timeout=60, follow_redirects=False)


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    await client.aclose()


app = FastAPI(title="Phone simulator", docs_url=None, redoc_url=None, lifespan=lifespan)
app.mount("/phone/static", StaticFiles(directory=STATIC), name="static")
messages: list[dict] = []
ids = itertools.count(1)


def digits(number: str) -> str:
    return "".join(c for c in number if c.isdigit())[-10:]


def my_address() -> str:
    try:
        return socket.gethostbyname(socket.gethostname())
    except OSError:
        return "unknown"


# ---------------------------------------------------------------- SMS gateway (called by the shop's backend)
class Sms(BaseModel):
    to: str = Field(min_length=10, max_length=20)
    text: str = Field(min_length=1, max_length=2000)
    sender: str = Field(default="SHOP", max_length=20)


@app.post("/sms")
def receive(sms: Sms, request: Request):
    message = {"id": next(ids), "to": digits(sms.to), "text": sms.text, "sender": sms.sender or "SHOP",
               "at": datetime.now().isoformat(timespec="seconds"),
               "from_address": request.client.host if request.client else ""}
    messages.append(message)
    del messages[:-KEEP]
    return {"ok": True, "id": message["id"]}


@app.get("/phone/inbox")
def inbox(number: str = "", after: int = 0):
    """Messages to this phone's number (or all of them, for the gateway log), oldest first."""
    wanted = digits(number)
    return [m for m in messages if m["id"] > after and (not wanted or m["to"] == wanted)]


@app.post("/phone/clear")
def clear():
    messages.clear()
    return {"ok": True}


@app.get("/phone/info")
async def info():
    shop = {}
    try:
        shop = (await client.get(f"{BACKEND}/portal/shop", timeout=5)).json()
    except (httpx.HTTPError, ValueError):
        pass
    return {"address": my_address(), "backend": BACKEND, "shop": shop}


@app.get("/")
def screen():
    return FileResponse(STATIC / "index.html", headers={"Cache-Control": "no-cache"})


# ---------------------------------------------------------------- the phone's network: shop pages and API
SKIP = {"host", "content-length", "connection", "keep-alive", "transfer-encoding", "content-encoding", "upgrade",
        "accept-encoding"}


async def forward(request: Request, url: str) -> Response:
    headers = {k: v for k, v in request.headers.items() if k.lower() not in SKIP}
    try:
        answer = await client.request(request.method, url, params=request.query_params, headers=headers,
                                      content=await request.body())
    except httpx.HTTPError as error:
        raise HTTPException(502, f"The shop could not be reached from this phone ({type(error).__name__})")
    kept = {k: v for k, v in answer.headers.items() if k.lower() not in SKIP | {"x-frame-options"}}
    return Response(answer.content, status_code=answer.status_code, headers=kept)


METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"]


@app.websocket("/api/portal/live")
async def shop_voice(browser: WebSocket):
    """The ordering page's voice conversation, passed through to the shop's backend from this phone's address."""
    await browser.accept()
    url = BACKEND.replace("http", "ws", 1) + "/portal/live"
    try:
        async with websockets.connect(url, max_size=None, open_timeout=8) as shop:
            async def up():
                while True:
                    message = await browser.receive()
                    if message["type"] == "websocket.disconnect":
                        return
                    if message.get("bytes") is not None:
                        await shop.send(message["bytes"])
                    elif message.get("text") is not None:
                        await shop.send(message["text"])

            async def down():
                async for message in shop:
                    if isinstance(message, bytes):
                        await browser.send_bytes(message)
                    else:
                        await browser.send_text(message)

            sides = [asyncio.create_task(up()), asyncio.create_task(down())]
            await asyncio.wait(sides, return_when=asyncio.FIRST_COMPLETED)
            for side in sides:
                side.cancel()
    except (OSError, websockets.WebSocketException, WebSocketDisconnect):
        pass
    try:
        await browser.close()
    except RuntimeError:
        pass


@app.api_route("/api/{path:path}", methods=METHODS)
async def shop_api(path: str, request: Request):
    return await forward(request, f"{BACKEND}/{path}")


@app.api_route("/{path:path}", methods=["GET"])
async def shop_pages(path: str, request: Request):
    return await forward(request, f"{FRONTEND}/{path}")


