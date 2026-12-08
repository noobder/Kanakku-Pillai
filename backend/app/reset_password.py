"""Set a new password when someone, including the master, has forgotten it.

    docker compose exec backend python -m app.reset_password USERNAME

Only someone with access to this computer can run it.
"""

import getpass
import sys

from sqlmodel import Session, select

from .auth import forget_user, hash_password
from .db import create_tables, engine
from .models import User


def main() -> int:
    create_tables()
    with Session(engine) as session:
        users = session.exec(select(User)).all()
        wanted = sys.argv[1].strip().lower() if len(sys.argv) > 1 else ""
        user = next((u for u in users if u.username == wanted), None)
        if not user:
            print("Usage: python -m app.reset_password USERNAME")
            print("Accounts:", ", ".join(f"{u.username} ({u.role})" for u in users) or "none")
            return 2
        password = getpass.getpass(f"New password for {user.username}: ")
        if len(password) < 6:
            print("At least 6 characters.")
            return 2
        user.password_hash = hash_password(password)
        forget_user(session, user.id)  # signs out every device
        session.add(user)
        session.commit()
    print("Password changed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
