"""Kanakku Pillai API."""

import logging
import os

from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlmodel import Session

from .db import create_tables, engine, get_session
from .ledger import protect, unprotect
from .i18n import get_lang, language_of, tr
from .parser import server_key
from .routers import customers, items, orders, parse, shop_words, summary, upi, export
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
    with Session(engine) as session:
        seed_if_empty(session)
    yield


app = FastAPI(title="Kanakku Pillai API", lifespan=lifespan)

APP_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]
API_ORIGINS = ["http://localhost:8000", "http://127.0.0.1:8000"]  # "Try it out" on /docs


@app.middleware("http")
async def refuse_foreign_writes(request: Request, call_next):
    """CORS only hides responses; without this any web page could still POST /reset."""
    origin = request.headers.get("origin")
    if request.method not in {"GET", "HEAD", "OPTIONS"} and origin and origin not in APP_ORIGINS + API_ORIGINS:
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
)

for module in (parse, customers, items, orders, summary, upi, shop_words, export):
    app.include_router(module.router)


def reset_allowed() -> bool:
    """The demo reset erases every record, so it stays off unless asked for."""
    return os.getenv("ALLOW_DEMO_RESET", "").strip() == "1"


@app.get("/health", tags=["admin"])
def health():
    return {"ok": True, "gemini_server_key": bool(server_key()), "reset_allowed": reset_allowed()}


@app.post("/reset", tags=["admin"])
def reset(session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    if not reset_allowed():
        raise HTTPException(403, tr(lang, "reset_off"))
    unprotect(engine)
    try:
        reset_data(session)
    finally:
        protect(engine)
    return {"ok": True}
