import os
import sys
import tempfile
from pathlib import Path

# Must be set before the app is imported. Empty values also stop backend/.env
# from supplying a real key, so tests never call the real LLM.
_db = Path(tempfile.mkdtemp()) / "test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_db.as_posix()}"
os.environ["GEMINI_API_KEY"] = ""
os.environ["ALLOW_DEMO_RESET"] = "1"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlmodel import Session  # noqa: E402

from app.db import create_tables, engine  # noqa: E402
from app.ledger import protect, unprotect  # noqa: E402
from app.main import app  # noqa: E402
from app.routers.parse import load_context  # noqa: E402
from app.seed import reset_data  # noqa: E402


@pytest.fixture()
def session():
    create_tables()
    with Session(engine) as s:
        unprotect(engine)
        reset_data(s)
        protect(engine)
        yield s


@pytest.fixture()
def context(session):
    return load_context(session)


@pytest.fixture()
def client(session):
    with TestClient(app) as c:
        yield c
