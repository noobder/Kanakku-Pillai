"""Does Gemini understand the shop's commands? Runs real, billable calls.

    cd backend
    $env:GEMINI_API_KEY = "your key"      # or put it in backend/.env
    .venv\\Scripts\\python scripts\\check_gemini.py
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.stdout.reconfigure(encoding="utf-8")

from sqlmodel import Session  # noqa: E402

from app.db import create_tables, engine  # noqa: E402
from app.parser import parse_command  # noqa: E402
from app.routers.parse import load_context  # noqa: E402
from app.seed import seed_if_empty  # noqa: E402

# (said, type, customer or item, amount)
CASES = [
    ("Ramesh ka 520 udhaar likho", "add_credit", "Ramesh Kumar", 520),
    ("Ramesh took some things, put it on his tab, two hundred", "add_credit", "Ramesh Kumar", 200),
    ("शर्मा जी 340 का सामान ले गए, पैसे बाद में देंगे", "add_credit", "Sharma ji", 340),
    ("ரமேஷ் 520 ரூபாய்க்கு பொருள் வாங்கினார், அப்புறம் தருவார்", "add_credit", "Ramesh Kumar", 520),
    ("Gupta cleared five hundred of his dues", "record_payment", "Gupta ji", 500),
    ("குப்தா ஜி ஐநூறு ரூபாய் கொடுத்துட்டார்", "record_payment", "Gupta ji", 500),
    ("Ramesh ka 500, nahi nahi, 300 udhaar likho", "add_credit", "Ramesh Kumar", 300),
    ("Rakesh ne 200 diye", "record_payment", "Rakesh", 200),
    ("Pinku ki mummy ka kitna hua", "check_balance", "Sunita Verma", None),
    ("सुनीता से कितने पैसे लेने हैं", "check_balance", "Sunita Verma", None),
    ("Are we running low on sugar?", "stock_check", "Sugar", None),
    ("மேகி இன்னும் எவ்வளவு இருக்கு", "stock_check", "Maggi", None),
    ("ek packet doodh gaya, paise mil gaye", "record_sale", "Amul Milk", None),
    ("biscuit khatam ho rahe hain, Parle-G ke do case mangwa lo", "place_order", "Parle-G", None),
    ("How did the shop do today?", "daily_summary", None, None),
    ("இன்னைக்கு வியாபாரம் எப்படி", "daily_summary", None, None),
    ("Ramesh ka 500 udhaar mat likhna", "unknown", None, None),
    ("kal cricket match kaun jeeta", "unknown", None, None),
    ("haan theek hai kar do", "confirm", None, None),
    ("rehne do, mat karo", "cancel", None, None),
    ("who owes me the most?", "question", None, None),
    ("என்னென்ன பொருள் தீரப்போகுது", "question", None, None),
    ("add a new customer called Meena Kumari", "add_customer", "Meena Kumari", None),
]


def main() -> int:
    key = os.getenv("GEMINI_API_KEY", "").strip()
    if not key:
        print("Set GEMINI_API_KEY first.")
        return 2
    create_tables()
    with Session(engine) as session:
        seed_if_empty(session)
        context = load_context(session)

    passed = 0
    for said, kind, who, amount in CASES:
        intent = parse_command(said, context, api_key=key)
        if intent.llm_error:
            print(f"Gemini was not used ({intent.llm_error}). Fix this before reading the results.")
            return 2
        got = intent.customer or intent.item or (intent.items[0].item if intent.items else None)
        ok = intent.type == kind and (who is None or got == who) and (amount is None or intent.amount == amount)
        passed += ok
        print(f"{'ok  ' if ok else 'FAIL'} {said}\n     -> {intent.type} | {got} | {intent.amount}")
    print(f"\n{passed}/{len(CASES)} understood correctly")
    return 0 if passed == len(CASES) else 1


if __name__ == "__main__":
    raise SystemExit(main())
