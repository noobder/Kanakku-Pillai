"""POST /wake: a short burst of speech from the microphone; was it "Kanakku"? Any signed-in user."""

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlmodel import Session

from .. import wake
from ..auth import current_user
from ..db import get_session

router = APIRouter(tags=["voice"], dependencies=[Depends(current_user)])
MAX_BYTES = int(wake.MAX_SECONDS * wake.RATE * 2) + 4096


@router.post("/wake")
async def heard(request: Request, session: Session = Depends(get_session)):
    if not wake.available():
        raise HTTPException(503, "The wake word listener is not available.")
    pcm = await request.body()
    if len(pcm) > MAX_BYTES or len(pcm) < wake.RATE // 5:  # 16-bit, 16 kHz, mono; 0.1 s to 4.5 s
        raise HTTPException(400, "Send 0.1 to 4.5 seconds of 16 kHz 16-bit mono audio.")
    from starlette.concurrency import run_in_threadpool

    from .shop import assistant_name

    name = assistant_name(session)

    try:
        return await run_in_threadpool(wake.hear, pcm, name)
    except RuntimeError:
        raise HTTPException(503, "The wake word listener is not available.")
