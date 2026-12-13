"""Kanakku Pillai API."""

import asyncio
import logging
import os

from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlmodel import Session

from .auth import admin_user, master_user, current_user, record
from .backup import backup_daily
from .db import create_tables, engine, get_session
from .ledger import protect, unprotect
from .i18n import get_lang, language_of, tr
from .origins import app_origins
from .parser import server_key
from . import otp, wake
from .routers import wake as wake_router
from .routers import portal, reminders, board, shop, customers, items, orders, parse, summary, upi, export, live, auth, chat, dashboard, notes, products, purchases
from .seed import reset_data, seed_if_empty


# Show which engine handled each command. Intent and confidence only: never the words or the key.
_log = logging.getLogger("kanakku")
if not _log.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(levelname)s:     %(name)s %(message)s"))
    _log.addHandler(handler)
    _log.setLevel(logging.INFO)


@asynccontextmanager
async def lifespan(_: FastAPI):
    create_tables()
    # Sample data is only added when asked for; a real shop starts empty.
    if os.getenv("SEED_DEMO", "").strip() == "1":
        with Session(engine) as session:
            seed_if_empty(session)
    wake.warm_up()
    backups = asyncio.create_task(backup_daily())
    reminding = asyncio.create_task(reminders.remind_daily())
    yield
    backups.cancel()
    reminding.cancel()


app = FastAPI(title="Kanakku Pillai API", lifespan=lifespan)

APP_ORIGINS = app_origins()  # set per shop with the APP_ORIGINS setting
API_ORIGINS = ["http://localhost:8000", "http://127.0.0.1:8000"]  # "Try it out" on /docs


@app.middleware("http")
async def refuse_foreign_writes(request: Request, call_next):
    """CORS only hides responses; without this any web page could still POST /reset."""
    origin = request.headers.get("origin")
    # The customers' ordering pages (/portal/...) are opened from a QR code at any address; they carry their own
    # sign-in token in a header, never a cookie, so another site cannot act for the customer.
    if (request.method not in {"GET", "HEAD", "OPTIONS"} and origin and origin not in APP_ORIGINS + API_ORIGINS
            and not request.url.path.startswith("/portal/")):
        lang = language_of(request.headers.get("accept-language"))
        return JSONResponse({"detail": tr(lang, "not_allowed")}, status_code=403)
    return await call_next(request)


@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, error: RequestValidationError):
    # A short message, without echoing the input back (a NaN there crashed the response).
    problems = "; ".join(f"{e['loc'][-1]}: {e['msg']}" for e in error.errors())
    lang = language_of(request.headers.get("accept-language"))
    return JSONResponse({"detail": tr(lang, "bad_data", problems=problems)}, status_code=422)


app.add_middleware(
    CORSMiddleware,
    allow_origins=APP_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

# Everything about the shop needs a signed-in, approved user.
for module in (parse, customers, items):
    app.include_router(module.router, dependencies=[Depends(current_user)])
for module in (orders, export, summary, upi):  # money totals and the demo payment are the owner's
    app.include_router(module.router, dependencies=[Depends(admin_user)])
for module in (auth, chat, dashboard, notes, products, purchases, live, board, shop, wake_router, otp, portal, reminders):  # these check access themselves
    app.include_router(module.router)


def reset_allowed() -> bool:
    """The demo reset erases every record, so it stays off unless asked for."""
    return os.getenv("ALLOW_DEMO_RESET", "").strip() == "1"


@app.get("/health", tags=["admin"])
def health():
    return {"ok": True, "gemini_server_key": bool(server_key()), "reset_allowed": reset_allowed(), "wake_word": wake.available()}


@app.post("/reset", tags=["admin"])
def reset(session: Session = Depends(get_session), lang: str = Depends(get_lang), _=Depends(master_user)):
    if not reset_allowed():
        raise HTTPException(403, tr(lang, "reset_off"))
    unprotect(engine)
    try:
        reset_data(session)
        record(session, "demo_reset")
        session.commit()
    finally:
        protect(engine)
    return {"ok": True}
