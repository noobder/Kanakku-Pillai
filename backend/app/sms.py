"""Text messages (SMS) to customers: bills, statements, reminders, one-time codes and online order updates.

Which way a message goes, the first that is set up in backend/.env:
  * SMS_SIMULATOR_URL: the phone simulator (`phone` service, see phone/README.md). Every SMS is handed to it, and
    it shows each one on its simulated phone or in its gateway log. For demos; leave it empty for a real shop.
  * Twilio:   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM
  * Fast2SMS: FAST2SMS_API_KEY (Indian numbers, quick route)
  * none: nothing is sent by itself. The screen offers an sms: link that opens the phone's messages app with the
    text ready, and the owner sends it.

A message is always written by the app from a fixed template; nothing here decides what it says.
"""

import logging
import os
from typing import Optional
from urllib.parse import quote

import httpx

log = logging.getLogger("kanakku.sms")
SENDER = "KANAKKU"  # shown as the sender on the simulated phone


def _env(name: str) -> str:
    return os.getenv(name, "").strip()


def provider() -> str:
    if _env("SMS_SIMULATOR_URL"):
        return "simulator"
    if _env("TWILIO_ACCOUNT_SID") and _env("TWILIO_AUTH_TOKEN") and _env("TWILIO_FROM"):
        return "twilio"
    if _env("FAST2SMS_API_KEY"):
        return "fast2sms"
    return "none"


def ready() -> bool:
    """True when messages go out by themselves."""
    return provider() != "none"


def link(phone: str, text: str) -> str:
    """Opens the messages app with the text ready (used when nothing is set up)."""
    return f"sms:+{phone}?body={quote(text)}"


def send(phone: str, text: str, sender: str = "") -> Optional[str]:
    """Sends one SMS. None when it went, otherwise why not (never a key)."""
    how = provider()
    if how == "none":
        return "not_set_up"
    try:
        with httpx.Client(timeout=10) as client:
            if how == "simulator":
                response = client.post(_env("SMS_SIMULATOR_URL"),
                                       json={"to": phone, "text": text, "sender": (sender or SENDER)[:20]})
            elif how == "twilio":
                sid = _env("TWILIO_ACCOUNT_SID")
                response = client.post(f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
                                       auth=(sid, _env("TWILIO_AUTH_TOKEN")),
                                       data={"To": f"+{phone}", "From": _env("TWILIO_FROM"), "Body": text})
            else:
                response = client.post("https://www.fast2sms.com/dev/bulkV2",
                                       headers={"authorization": _env("FAST2SMS_API_KEY")},
                                       json={"route": "q", "message": text, "numbers": phone[-10:]})
        if response.status_code >= 400:
            log.warning("sms not sent by %s: HTTP %s", how, response.status_code)
            return f"SMS refused (HTTP {response.status_code})"
        if how == "fast2sms" and not response.json().get("return"):  # Fast2SMS answers 200 even when it refuses
            return "SMS refused"
        return None
    except (httpx.HTTPError, ValueError) as error:
        log.warning("sms not sent by %s: %s", how, type(error).__name__)
        return "SMS service could not be reached"
