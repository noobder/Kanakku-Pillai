"""Notes for the owner. Everyone can leave one; only the owner's side sees them all."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..auth import admin_user, current_user, record
from ..db import get_session
from ..i18n import get_lang, tr
from ..models import Note, User

router = APIRouter(tags=["notes"])


class NoteIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)


def note_out(note: Note) -> dict:
    return {"id": note.id, "author": note.user_name, "text": note.text, "done": note.done,
            "created_at": note.created_at.isoformat()}


@router.get("/notes")
def list_notes(session: Session = Depends(get_session), user: User = Depends(current_user)):
    query = select(Note).order_by(Note.done, Note.id.desc()).limit(200)
    if user.role == "employee":
        query = query.where(Note.user_id == user.id)
    return [note_out(n) for n in session.exec(query).all()]


@router.post("/notes", status_code=201)
def add_note(body: NoteIn, session: Session = Depends(get_session), user: User = Depends(current_user),
             lang: str = Depends(get_lang)):
    text = " ".join(body.text.split())
    if not text:
        raise HTTPException(400, tr(lang, "empty_note"))
    note = Note(user_id=user.id, user_name=user.name, text=text)
    session.add(note)
    record(session, "note_added")
    session.commit()
    session.refresh(note)
    return note_out(note)


@router.post("/notes/{note_id}/done")
def finish_note(note_id: int, session: Session = Depends(get_session), _: User = Depends(admin_user),
                lang: str = Depends(get_lang)):
    note = session.get(Note, note_id)
    if not note:
        raise HTTPException(404, tr(lang, "note_not_found"))
    note.done = True
    session.add(note)
    session.commit()
    session.refresh(note)
    return note_out(note)
