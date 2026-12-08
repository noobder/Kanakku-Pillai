"""The conversation transcript, stored on this computer, by date and by person."""

from datetime import date, datetime, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..auth import current_user
from ..db import get_session
from ..models import ChatMessage, User

router = APIRouter(tags=["chat"])


class Line(BaseModel):
    who: Literal["you", "ai"]
    text: str = Field(min_length=1, max_length=4000)


def whose(user: User, wanted: Optional[int]) -> int:
    """Employees only ever read their own."""
    return user.id if user.role == "employee" or wanted is None else wanted


def lines_of(session: Session, user_id: int, day: date) -> list[ChatMessage]:
    start = datetime.combine(day, datetime.min.time())
    return list(session.exec(select(ChatMessage).where(
        ChatMessage.user_id == user_id, ChatMessage.created_at >= start,
        ChatMessage.created_at < start + timedelta(days=1)).order_by(ChatMessage.id)).all())


def out(line: ChatMessage) -> dict:
    return {"id": line.id, "who": line.who, "text": line.text, "created_at": line.created_at.isoformat()}


@router.post("/chat", status_code=201)
def add(body: Line, session: Session = Depends(get_session), user: User = Depends(current_user)):
    line = ChatMessage(user_id=user.id, user_name=user.name, who=body.who, text=body.text.strip())
    session.add(line)
    session.commit()
    session.refresh(line)
    return out(line)


@router.get("/chat")
def read(day: Optional[date] = None, user_id: Optional[int] = None, session: Session = Depends(get_session),
         user: User = Depends(current_user)):
    return [out(m) for m in lines_of(session, whose(user, user_id), day or date.today())]


@router.get("/chat/days")
def days(session: Session = Depends(get_session), user: User = Depends(current_user)):
    """Which dates have a conversation, and whose."""
    query = select(ChatMessage.user_id, ChatMessage.user_name, ChatMessage.created_at)
    if user.role == "employee":
        query = query.where(ChatMessage.user_id == user.id)
    found = {(at.date().isoformat(), uid): name for uid, name, at in session.exec(query).all()}
    return [{"day": day, "user_id": uid, "user": name} for (day, uid), name in sorted(found.items(), reverse=True)]


@router.get("/chat/transcript.txt", response_class=PlainTextResponse)
def transcript(day: Optional[date] = None, user_id: Optional[int] = None, session: Session = Depends(get_session),
               user: User = Depends(current_user)):
    day = day or date.today()
    lines = lines_of(session, whose(user, user_id), day)
    name = lines[0].user_name if lines else user.name
    body = "\n".join(f"[{m.created_at:%H:%M}] {name if m.who == 'you' else 'Kanakku Pillai'}: {m.text}" for m in lines)
    return PlainTextResponse(f"Conversation of {name}, {day.isoformat()}\n\n{body}\n",
                             headers={"Content-Disposition": f'attachment; filename="chat-{day.isoformat()}.txt"'})
