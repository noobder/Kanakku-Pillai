"""Sign up, sign in, and the master's approval of other admins."""

import re
import threading
import time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..auth import (bearer, current_user, forget_token, forget_user, hash_password, master_user, new_token,
                    password_matches, record)
from ..db import get_session
from ..i18n import get_lang, tr
from ..models import Customer, Item, User
from ..seed import seed_data

router = APIRouter(tags=["accounts"])

MAX_FAILURES, LOCK_SECONDS = 5, 60
MAX_PENDING = 20
_failures: dict[str, list[float]] = {}
_first_account = threading.Lock()  # two people must not both become master


class Register(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    username: str = Field(min_length=3, max_length=60)
    password: str = Field(min_length=6, max_length=100)
    as_worker: bool = False  # asking for the limited account
    sample_data: bool = False  # only honoured for the very first account of an empty shop


class Login(BaseModel):
    username: str = Field(max_length=60)
    password: str = Field(max_length=100)


def user_out(user: User) -> dict:
    return {"id": user.id, "name": user.name, "username": user.username, "role": user.role,
            "status": user.status, "created_at": user.created_at.isoformat()}


def shop_is_empty(session: Session) -> bool:
    return not session.exec(select(Customer)).first() and not session.exec(select(Item)).first()


@router.get("/auth/status")
def status(session: Session = Depends(get_session)):
    has_users = session.exec(select(User)).first() is not None
    return {"needs_setup": not has_users, "shop_empty": shop_is_empty(session)}


@router.post("/auth/register", status_code=201)
def register(body: Register, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    username = body.username.strip().lower()
    name = " ".join(body.name.split())
    if not re.fullmatch(r"[a-z0-9._+@-]{3,60}", username):
        raise HTTPException(400, tr(lang, "bad_username"))
    if not name:
        raise HTTPException(400, tr(lang, "bad_name"))
    with _first_account:
        users = session.exec(select(User)).all()
        if any(u.username == username for u in users):
            raise HTTPException(409, tr(lang, "username_taken"))
        first = not users
        if not first and sum(u.status == "pending" for u in users) >= MAX_PENDING:
            raise HTTPException(429, tr(lang, "too_many_requests"))
        user = User(name=name, username=username, password_hash=hash_password(body.password),
                    role="master" if first else "employee" if body.as_worker else "admin", status="active" if first else "pending")
        session.add(user)
        session.flush()
        session.info["user"] = (user.id, user.name)
        record(session, "register", role=user.role)
        token = new_token(session, user) if first else None
        session.commit()
        if first and body.sample_data and shop_is_empty(session):
            seed_data(session)
    session.refresh(user)
    return {"user": user_out(user), "token": token}


@router.post("/auth/login")
def login(body: Login, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    username = body.username.strip().lower()
    recent = [t for t in _failures.get(username, []) if time.monotonic() - t < LOCK_SECONDS]
    if len(recent) >= MAX_FAILURES:
        raise HTTPException(429, tr(lang, "locked"))
    user = session.exec(select(User).where(User.username == username)).first()
    # Same work and same message whether or not the name exists.
    stored = user.password_hash if user else hash_password("no such user")
    if not password_matches(body.password, stored) or not user:
        _failures[username] = [*recent, time.monotonic()]
        record(session, "login_failed", username=username[:60])
        session.commit()
        raise HTTPException(401, tr(lang, "wrong_password"))
    _failures.pop(username, None)
    if user.status != "active":
        raise HTTPException(403, tr(lang, "waiting_approval" if user.status == "pending" else "account_blocked"))
    session.info["user"] = (user.id, user.name)
    record(session, "login")
    token = new_token(session, user)
    session.commit()
    session.refresh(user)
    return {"user": user_out(user), "token": token}


@router.get("/auth/me")
def me(user: User = Depends(current_user)):
    return user_out(user)


@router.post("/auth/logout")
def logout(token: str = Depends(bearer), session: Session = Depends(get_session),
           _: User = Depends(current_user)):
    forget_token(session, token)
    session.commit()
    return {"ok": True}


@router.get("/users")
def list_users(session: Session = Depends(get_session), _: User = Depends(master_user)):
    return [user_out(u) for u in session.exec(select(User).order_by(User.id)).all()]


@router.post("/users/{user_id}/{decision}")
def decide(user_id: int, decision: Literal["approve", "employee", "reject", "disable"], session: Session = Depends(get_session),
           _: User = Depends(master_user), lang: str = Depends(get_lang)):
    user = session.get(User, user_id)
    if not user:
        raise HTTPException(404, tr(lang, "user_not_found"))
    if user.role == "master":
        raise HTTPException(400, tr(lang, "master_protected"))
    if decision in ("approve", "employee"):
        user.role = "admin" if decision == "approve" else "employee"
        forget_user(session, user.id)  # a changed role starts with a fresh sign-in
    user.status = {"approve": "active", "employee": "active", "reject": "rejected", "disable": "disabled"}[decision]
    if user.status != "active":
        forget_user(session, user.id)
    session.add(user)
    record(session, f"user_{decision}", name=user.name, username=user.username)
    session.commit()
    session.refresh(user)
    return user_out(user)
