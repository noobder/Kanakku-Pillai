"""Checking a customer's mobile number with a one-time code before it is saved.

    POST /otp/send {phone}        -> a 6 digit code goes to that number (valid 5 minutes)
    POST /otp/verify {phone, code} -> a pass for that number (valid 15 minutes, used once)

A new customer, a mobile number added to an old customer, and any edit of a customer's details need the pass for
the number that will be on file. CUSTOMER_OTP=0 switches the check off.

How the code is sent, in this order, whichever is set up in backend/.env:
  * SMS_SIMULATOR_URL: the phone simulator (demo). The code arrives as an SMS on the simulated phone.
  * Twilio Verify: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SID. Twilio makes, sends and checks the code
    (SMS, or WhatsApp with TWILIO_VERIFY_CHANNEL=whatsapp); it takes care of India's DLT rules for SMS. The easiest.
  * Twilio SMS:   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM
  * Fast2SMS:     FAST2SMS_API_KEY (Indian numbers, OTP route)
  * WhatsApp:     WHATSAPP_TOKEN, WHATSAPP_PHONE_ID and WHATSAPP_OTP_TEMPLATE (an approved authentication template)
  * none of them: demo mode. The code is shown on the shop's own screen, so the flow can be tried without SMS.
    It proves nothing about the number; the screen says so.
"""

import hashlib
import logging
import os
import secrets
from datetime import datetime, timedelta
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from .auth import current_user
from .db import get_session
from .i18n import get_lang, tr
from .models import PhoneCheck

log = logging.getLogger("kanakku.otp")
router = APIRouter(tags=["otp"], dependencies=[Depends(current_user)])

CODE_MINUTES, PASS_MINUTES = 5, 15
MAX_TRIES = 5  # wrong codes before a new one must be asked for
RESEND_SECONDS = 30
PER_HOUR = 5  # codes to one number


def required() -> bool:
    return os.getenv("CUSTOMER_OTP", "1").strip() != "0"


def provider() -> str:
    env = lambda name: os.getenv(name, "").strip()  # noqa: E731
    if env("SMS_SIMULATOR_URL"):
        return "simulator"
    if env("TWILIO_ACCOUNT_SID") and env("TWILIO_AUTH_TOKEN") and env("TWILIO_VERIFY_SID"):
        return "verify"
    if env("TWILIO_ACCOUNT_SID") and env("TWILIO_AUTH_TOKEN") and env("TWILIO_FROM"):
        return "sms"
    if env("FAST2SMS_API_KEY"):
        return "fast2sms"
    if env("WHATSAPP_TOKEN") and env("WHATSAPP_PHONE_ID") and env("WHATSAPP_OTP_TEMPLATE"):
        return "whatsapp"
    return "demo"


def _hash(*parts: str) -> str:
    return hashlib.sha256("|".join(parts).encode()).hexdigest()


VERIFY = "https://verify.twilio.com/v2/Services"
VERIFIED = "twilio-verify"  # stands in for the code of a check that Twilio holds


def _twilio(path: str, data: dict) -> httpx.Response:
    env = lambda name: os.getenv(name, "").strip()  # noqa: E731
    with httpx.Client(timeout=10) as client:
        return client.post(f"{VERIFY}/{env('TWILIO_VERIFY_SID')}/{path}", data=data,
                           auth=(env("TWILIO_ACCOUNT_SID"), env("TWILIO_AUTH_TOKEN")))


def _verify_send(phone: str, lang: str) -> Optional[str]:
    try:
        response = _twilio("Verifications", {"To": f"+{phone}", "Locale": lang if lang in ("en", "hi") else "en",
                                             "Channel": os.getenv("TWILIO_VERIFY_CHANNEL", "sms").strip() or "sms"})
    except httpx.HTTPError as error:
        log.warning("code not sent by twilio verify: %s", type(error).__name__)
        return type(error).__name__
    if response.status_code >= 400:
        log.warning("code not sent by twilio verify: HTTP %s %s", response.status_code, response.text[:200])
        return f"HTTP {response.status_code}"
    return None


def _verify_check(phone: str, code: str) -> bool:
    try:
        response = _twilio("VerificationCheck", {"To": f"+{phone}", "Code": code})
    except httpx.HTTPError as error:
        log.warning("twilio verify check failed: %s", type(error).__name__)
        return False
    return response.status_code < 400 and response.json().get("status") == "approved"


def _deliver(how: str, phone: str, code: str, text: str) -> Optional[str]:
    """Sends the code. None when it went, otherwise why not (never a key)."""
    env = lambda name: os.getenv(name, "").strip()  # noqa: E731
    if how == "simulator":
        from . import sms

        return sms.send(phone, text)
    try:
        with httpx.Client(timeout=10) as client:
            if how == "sms":
                sid = env("TWILIO_ACCOUNT_SID")
                response = client.post(f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
                                       auth=(sid, env("TWILIO_AUTH_TOKEN")),
                                       data={"To": f"+{phone}", "From": env("TWILIO_FROM"), "Body": text})
            elif how == "fast2sms":
                response = client.post("https://www.fast2sms.com/dev/bulkV2",
                                       headers={"authorization": env("FAST2SMS_API_KEY")},
                                       json={"route": "otp", "variables_values": code, "numbers": phone[-10:]})
            else:
                from .routers.shop import GRAPH

                response = client.post(
                    f"{GRAPH}/{env('WHATSAPP_PHONE_ID')}/messages",
                    headers={"Authorization": f"Bearer {env('WHATSAPP_TOKEN')}"},
                    json={"messaging_product": "whatsapp", "to": phone, "type": "template", "template": {
                        "name": env("WHATSAPP_OTP_TEMPLATE"),
                        "language": {"code": env("WHATSAPP_TEMPLATE_LANG") or "en"},
                        "components": [{"type": "body", "parameters": [{"type": "text", "text": code}]},
                                       {"type": "button", "sub_type": "url", "index": "0",
                                        "parameters": [{"type": "text", "text": code}]}]}})
        if response.status_code >= 400:
            log.warning("code not sent by %s: HTTP %s %s", how, response.status_code, response.text[:200])
            return f"HTTP {response.status_code}"
        if how == "fast2sms" and not response.json().get("return"):  # Fast2SMS answers 200 even when it refuses
            log.warning("code not sent by fast2sms: %s", str(response.json().get("message"))[:200])
            return "refused"
        return None
    except httpx.HTTPError as error:
        log.warning("code not sent by %s: %s", how, type(error).__name__)
        return type(error).__name__


def send_code(session: Session, phone: str, lang: str, shop_name: str = "") -> dict:
    now = datetime.now()
    recent = session.exec(select(PhoneCheck).where(PhoneCheck.phone == phone,
                                                   PhoneCheck.created_at >= now - timedelta(hours=1))).all()
    if recent and (now - max(c.created_at for c in recent)).total_seconds() < RESEND_SECONDS:
        raise HTTPException(429, tr(lang, "otp_wait"))
    if len(recent) >= PER_HOUR:
        raise HTTPException(429, tr(lang, "otp_too_many"))
    code = f"{secrets.randbelow(1_000_000):06d}"
    how = provider()
    if how == "verify":
        if _verify_send(phone, lang):
            raise HTTPException(502, tr(lang, "otp_not_sent"))
        code = VERIFIED
    elif how != "demo":
        problem = _deliver(how, phone, code, tr(lang, "otp_text", code=code, shop=shop_name or "Kanakku Pillai"))
        if problem:
            raise HTTPException(502, tr(lang, "otp_not_sent"))
    session.add(PhoneCheck(phone=phone, code_hash=_hash(phone, code), expires_at=now + timedelta(minutes=CODE_MINUTES)))
    session.commit()
    result = {"sent_by": how, "expires_in": CODE_MINUTES * 60, "to": f"••••{phone[-4:]}"}
    if how == "demo":
        result["demo_code"] = code  # no SMS set up: shown on the shop's screen so the flow can still be tried
    return result


def verify_code(session: Session, phone: str, code: str, lang: str) -> str:
    """The pass for this number, or an error saying what was wrong."""
    check = session.exec(select(PhoneCheck).where(PhoneCheck.phone == phone, PhoneCheck.token_hash == "")
                         .order_by(PhoneCheck.id.desc())).first()
    if not check or check.expires_at < datetime.now():
        raise HTTPException(400, tr(lang, "otp_expired"))
    if check.tries >= MAX_TRIES:
        raise HTTPException(429, tr(lang, "otp_too_many"))
    digits = "".join(c for c in code if c.isdigit())
    held_by_twilio = secrets.compare_digest(check.code_hash, _hash(phone, VERIFIED))
    right = _verify_check(phone, digits) if held_by_twilio else secrets.compare_digest(check.code_hash, _hash(phone, digits))
    if not right:
        check.tries += 1
        session.add(check)
        session.commit()
        raise HTTPException(400, tr(lang, "otp_wrong"))
    token = secrets.token_urlsafe(24)
    check.token_hash, check.token_expires_at = _hash(token), datetime.now() + timedelta(minutes=PASS_MINUTES)
    session.add(check)
    session.commit()
    return token


def require(session: Session, phone: str, token: str, lang: str) -> None:
    """Refuses unless `token` is an unused pass for exactly this number. Uses it up (saved with the caller's commit)."""
    if not required():
        return
    check = session.exec(select(PhoneCheck).where(PhoneCheck.token_hash == _hash(token or "-"))).first()
    if not check or check.used or check.phone != phone or (check.token_expires_at or datetime.min) < datetime.now():
        raise HTTPException(400, tr(lang, "otp_needed"))
    check.used = True
    session.add(check)


class SendIn(BaseModel):
    phone: str = Field(max_length=25)


class VerifyIn(BaseModel):
    phone: str = Field(max_length=25)
    code: str = Field(max_length=12)


def _phone(raw: str, lang: str) -> str:
    from .routers.customers import clean_phone

    phone = clean_phone(raw)
    if not phone:
        raise HTTPException(400, tr(lang, "bad_phone" if phone is None else "phone_needed"))
    return phone


@router.get("/otp")
def otp_settings():
    """Whether customers' numbers are checked, and how the code is sent."""
    return {"required": required(), "sent_by": provider()}


@router.post("/otp/send")
def send(body: SendIn, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    from .routers.shop import shop_details

    return send_code(session, _phone(body.phone, lang), lang, shop_details(session)["shop_name"])


@router.post("/otp/verify")
def verify(body: VerifyIn, session: Session = Depends(get_session), lang: str = Depends(get_lang)):
    phone = _phone(body.phone, lang)
    return {"token": verify_code(session, phone, body.code, lang), "phone": phone}
