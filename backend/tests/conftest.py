import os
import sys
import tempfile
from pathlib import Path

# Must be set before the app is imported. Empty values also stop backend/.env
# from supplying a real key, so tests never call the real LLM.
_db = Path(tempfile.mkdtemp()) / "test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_db.as_posix()}"
os.environ["GEMINI_API_KEY"] = ""
# empty, so a developer's backend/.env cannot change what the tests expect
os.environ["GEMINI_LIVE_MODEL"] = os.environ["GEMINI_VOICE"] = os.environ["GEMINI_MODEL"] = ""
os.environ.pop("GEMINI_LIVE_URL", None)
os.environ["ALLOW_DEMO_RESET"] = "1"
os.environ["CUSTOMER_OTP"] = "0"  # tests that check the code switch it on themselves
os.environ["SEED_DEMO"] = "1"
# The screen agent and RAG run on stand-in models in tests (app.agent.llm.use_models), never on Gemini,
# and the wake word recogniser is not loaded.
os.environ["AGENT_LLM"] = os.environ["RAG_EMBEDDINGS"] = os.environ["WAKE_WORD"] = "off"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlmodel import Session  # noqa: E402

from app.db import create_tables, engine  # noqa: E402
from app.ledger import protect, unprotect  # noqa: E402
from app.main import app  # noqa: E402
from app.routers.parse import load_context  # noqa: E402
from app.seed import reset_data  # noqa: E402
from app.auth import hash_password, new_token  # noqa: E402
from app.models import Activity, AuthSession, ChatMessage, Note, User  # noqa: E402
from app.routers.auth import _failures  # noqa: E402
from sqlmodel import delete  # noqa: E402


@pytest.fixture(autouse=True)
def no_sms(monkeypatch):
    """No test sends a real SMS or reaches the phone simulator unless it sets that up itself."""
    for name in ("SMS_SIMULATOR_URL", "TWILIO_FROM", "FAST2SMS_API_KEY", "PORTAL_UPI_DEMO"):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture()
def session():
    create_tables()
    with Session(engine) as s:
        unprotect(engine)
        for table in (ChatMessage, Note, AuthSession, User, Activity):
            s.exec(delete(table))
        reset_data(s)
        protect(engine)
        _failures.clear()
        yield s


@pytest.fixture()
def context(session):
    return load_context(session)


@pytest.fixture()
def client(session):
    """A signed-in master admin."""
    master = User(name="Master", username="master", password_hash=hash_password("secret123"),
                  role="master", status="active")
    session.add(master)
    session.flush()
    token = new_token(session, master)
    session.commit()
    with TestClient(app) as c:
        c.headers["Authorization"] = f"Bearer {token}"
        c.token = token
        yield c
