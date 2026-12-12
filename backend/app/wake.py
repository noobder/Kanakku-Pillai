"""Hearing "Kanakku" with a small speech recogniser that runs inside this backend (Whisper tiny, offline).

The browser sends each short burst of speech (a word or a short sentence said on its own). It is written down here
and checked for the wake word, so it works in any voice without teaching. Nothing leaves this computer and nothing is
stored: the audio is dropped as soon as it has been written down.
"""

import logging
import os
import re
import threading
from typing import Optional

log = logging.getLogger("kanakku.wake")

RATE = 16_000
MAX_SECONDS = 4.5
# Nudges the recogniser towards the shop's word; on silence and noise it still writes nothing.
PROMPT = "Kanakku Pillai, the shop accountant."

# "Kanakku" as the recogniser tends to write it: Kanakku, Kanaku, Kanako, Kainakku, Kannakku...
# but not Kanaka, Kanakum ("can I come") or Kanana. The word must end in -ku / -ko / -koo.
_LATIN = re.compile(r"^k[a-z]{0,3}n{1,2}[aeiou]k{1,2}(?:u|uu|o|oo|ou)$")
_SCRIPT = ("கணக்", "कनक", "कणक")  # Tamil and Hindi spellings, should the recogniser write them

_model = None
_lock = threading.Lock()
_failed: Optional[str] = None


def enabled() -> bool:
    return os.getenv("WAKE_WORD", "on").strip().lower() != "off"


def _load():
    global _model, _failed
    with _lock:
        if _model is None and _failed is None:
            try:
                from faster_whisper import WhisperModel

                _model = WhisperModel(os.getenv("WAKE_MODEL") or "tiny", device="cpu", compute_type="int8",
                                      cpu_threads=int(os.getenv("WAKE_THREADS") or 4),
                                      download_root=os.getenv("WAKE_MODEL_DIR") or None)
            except Exception as error:  # not installed, or the model could not be loaded
                _failed = type(error).__name__
                log.warning("wake word recogniser unavailable: %s", _failed)
    return _model


def warm_up() -> None:
    """Load the model in the background at start-up, so the first "Kanakku" is answered quickly."""
    if enabled():
        threading.Thread(target=_load, daemon=True).start()


def available() -> bool:
    return enabled() and _failed is None


def wake_in(text: str) -> Optional[str]:
    """If the words start with the wake word (within the first three words), what was said after it; else None."""
    for stem in _SCRIPT:
        if stem in text[:40]:
            return text.split(stem, 1)[1].split(" ", 1)[-1].strip(" ,.!?-—:;") if " " in text.split(stem, 1)[1] else ""
    for word in re.findall(r"[a-z]+", text.lower())[:3]:
        if _LATIN.match(word):
            return re.split(re.escape(word), text, maxsplit=1, flags=re.IGNORECASE)[-1].strip(" ,.!?-—:;")
    return None


def transcribe(pcm: bytes) -> str:
    import numpy as np

    model = _load()
    if model is None:
        raise RuntimeError("unavailable")
    audio = np.frombuffer(pcm[: int(MAX_SECONDS * RATE) * 2], dtype=np.int16).astype(np.float32) / 32768
    with _lock:  # one at a time: the model is not shared between threads
        segments, _ = model.transcribe(audio, language=None if os.getenv("WAKE_ANY_LANGUAGE") else "en", beam_size=1,
                                       initial_prompt=PROMPT, without_timestamps=True,
                                       condition_on_previous_text=False)
        return " ".join(s.text for s in segments if s.no_speech_prob < 0.6).strip()


def hear(pcm: bytes) -> dict:
    heard = transcribe(pcm)
    rest = wake_in(heard)
    return {"woke": rest is not None, "heard": heard[:200], "rest": rest or ""}
