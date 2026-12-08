"""Passwords, sign-in tokens, who is asking, and the activity log.

The first account is the master. Anyone who registers later is an admin who cannot
sign in until the master approves them.
"""

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta
from typing import Optional

from fastapi import Depends, Header, HTTPException
from sqlmodel import Session, select

from .db import get_session
from .i18n import get_lang, tr
from .models import Activity, AuthSession, User

SESSION_DAYS = 30
WORKER_HOURS = 12  # a counter phone is shared, so a worker signs in again each day


def hash_password(password: str, salt: Optional[bytes] = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"{salt.hex()}${digest.hex()}"


def password_matches(password: str, stored: str) -> bool:
    salt, _ = stored.split("$", 1)
    return hmac.compare_digest(hash_password(password, bytes.fromhex(salt)), stored)


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()  # only the hash is stored


def new_token(session: Session, user: User) -> str:
    token = secrets.token_urlsafe(32)
    session.add(AuthSession(token_hash=_digest(token), user_id=user.id,
                            expires_at=datetime.now() + (timedelta(hours=WORKER_HOURS) if user.role == "employee"
                                                         else timedelta(days=SESSION_DAYS))))
    return token


def user_for_token(session: Session, token: str) -> Optional[User]:
    if not token:
        return None
    entry = session.exec(select(AuthSession).where(AuthSession.token_hash == _digest(token))).first()
    if not entry or entry.expires_at < datetime.now():
        return None
    user = session.get(User, entry.user_id)
    return user if user and user.status == "active" else None


def forget_token(session: Session, token: str) -> None:
    for entry in session.exec(select(AuthSession).where(AuthSession.token_hash == _digest(token))).all():
        session.delete(entry)


def forget_user(session: Session, user_id: int) -> None:
    for entry in session.exec(select(AuthSession).where(AuthSession.user_id == user_id)).all():
        session.delete(entry)


def bearer(authorization: Optional[str] = Header(default=None)) -> str:
    scheme, _, token = (authorization or "").partition(" ")
    return token.strip() if scheme.lower() == "bearer" else ""


def current_user(token: str = Depends(bearer), session: Session = Depends(get_session),
                 lang: str = Depends(get_lang)) -> User:
    user = user_for_token(session, token)
    if not user:
        raise HTTPException(401, tr(lang, "sign_in"))
    session.info["user"] = (user.id, user.name)  # read by record()
    return user


def master_user(user: User = Depends(current_user), lang: str = Depends(get_lang)) -> User:
    if user.role != "master":
        raise HTTPException(403, tr(lang, "master_only"))
    return user


def admin_user(user: User = Depends(current_user), lang: str = Depends(get_lang)) -> User:
    """The owner's side: employees may record and add, but not remove, reprice, export or buy."""
    if user.role == "employee":
        raise HTTPException(403, tr(lang, "admin_only"))
    return user


def record(session: Session, action: str, **detail) -> None:
    """Add one line to the activity log. The caller commits."""
    user_id, name = session.info.get("user", (None, "system"))
    session.add(Activity(user_id=user_id, user_name=name, action=action, detail=detail))
