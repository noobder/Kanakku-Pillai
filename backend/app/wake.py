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


def call_word(bot_name: str = "") -> str:
    """The word that wakes the assistant besides "Kanakku": the first word of the name the owner gave it."""
    first = (bot_name or "").split()[0] if (bot_name or "").split() else ""
    word = first.strip(" ,.!?-").lower()
    return "" if not word or _LATIN.match(word) or any(word.startswith(s) for s in _SCRIPT) else word


def _sound(word: str) -> str:
    """Spellings that sound the same: Lakshmi / Laxmi, Shankar / Sankar, Geeta / Gita."""
    for a, b in (("ksh", "x"), ("ks", "x"), ("sh", "s"), ("aa", "a"), ("ee", "i"), ("oo", "u"), ("w", "v"), ("th", "t"),
                 ("dh", "d"), ("bh", "b"), ("ph", "f"), ("y", "i")):
        word = word.replace(a, b)
    return word


GREETINGS = {"hey", "hi", "hello", "ok", "okay", "o", "oh", "ae", "ey"}


def _sounds_like(heard: str, word: str) -> bool:
    """Close enough to the name, but strict: a short name ("Hema") must not wake on "hem", "Emma" or "him"."""
    from rapidfuzz import fuzz

    a, b = _sound(heard), _sound(word)
    if a == b:
        return True
    if len(a) < 3 or a[0] != b[0] or abs(len(a) - len(b)) > 1:
        return False
    return fuzz.ratio(a, b) >= (85 if len(b) > 5 else 90)


def _after(text: str, word: str) -> str:
    return re.split(re.escape(word), text, maxsplit=1, flags=re.IGNORECASE)[-1].strip(" ,.!?-—:;")


def _opening(text: str) -> list[str]:
    """The word that opens the sentence, and the next one if the first was a greeting ("Hey Lakshmi")."""
    words = re.findall(r"[a-z]+", text.lower())[:2]
    return words[:2] if words and words[0] in GREETINGS else words[:1]


def wake_in(text: str, bot_name: str = "") -> Optional[str]:
    """If the sentence opens with the wake word, what was said after it; else None.

    Once the owner has named the assistant, only that name wakes it (and the full "Kanakku Pillai"): "kanakku" alone
    is an everyday word in a shop ("accounts" in Tamil) and must not wake it in the middle of a conversation.
    Without a name, "Kanakku" at the start of the sentence does."""
    custom = call_word(bot_name)
    text = text.strip()
    if custom:
        if not custom.isascii():
            if text.startswith(custom):
                after = text[len(custom):]
                return after.strip(" ,.!?-—:;")
            return None
        for word in _opening(text):
            if _sounds_like(word, custom):
                return _after(text, word)
        words = re.findall(r"[a-z]+", text.lower())
        start = 1 if words and words[0] in GREETINGS else 0
        if len(words) > start + 1 and _LATIN.match(words[start]) and words[start + 1].startswith(("pil", "pel")):
            return _after(text, words[start + 1])
        return None
    for stem in _SCRIPT:
        if text.startswith(stem) or any(text.startswith(g + " " + stem) for g in ("ஹலோ", "ஹே", "हेलो", "हे")):
            after = text.split(stem, 1)[1]
            return after.split(" ", 1)[-1].strip(" ,.!?-—:;") if " " in after else ""
    for word in _opening(text):
        if _LATIN.match(word):
            return _after(text, word)
    return None


def transcribe(pcm: bytes, bot_name: str = "") -> str:
    import numpy as np

    model = _load()
    if model is None:
        raise RuntimeError("unavailable")
    audio = np.frombuffer(pcm[: int(MAX_SECONDS * RATE) * 2], dtype=np.int16).astype(np.float32) / 32768
    with _lock:  # one at a time: the model is not shared between threads
        # With a name of its own, the prompt is only that name: "Kanakku Pillai" in the prompt makes the recogniser
        # write "Kanakku" for anything that sounds a little like it.
        prompt = f"{bot_name.strip()}." if call_word(bot_name) else PROMPT
        segments, _ = model.transcribe(audio, language=None if os.getenv("WAKE_ANY_LANGUAGE") else "en", beam_size=1,
                                       initial_prompt=prompt, without_timestamps=True,
                                       condition_on_previous_text=False)
        # Leave out what it only guessed (noise, a word it barely caught): a guess must not wake the assistant.
        return " ".join(s.text for s in segments if s.no_speech_prob < 0.5 and s.avg_logprob > -1.0).strip()


def hear(pcm: bytes, bot_name: str = "") -> dict:
    heard = transcribe(pcm, bot_name)
    rest = wake_in(heard, bot_name)
    return {"woke": rest is not None, "heard": heard[:200], "rest": rest or ""}
