"""Numbers spoken as words -> digits, for the transcript: "முப்பத்தைந்தாயிரத்து எழுநூற்று அறுபத்து மூன்று" -> 35,763.

Only runs of number words change; every other word stays as it was said.
"""

import re
import unicodedata

from .parser import tamil
from .parser.numbers import MULTIPLIERS, UNITS
from .parser.text import transliterate as latin_of

# Tamil number parts in Latin letters (as tamil.transliterate writes them). Spoken Tamil joins them into one word,
# "muppat-t-aint-ayirattu", so a word is split into these. Short forms are only used inside a longer word.
_FREE: dict[int, str] = {
    1: "onru onnu oru", 2: "irantu rentu", 3: "munru munu", 4: "nanku nalu", 5: "aintu anju ainthu", 6: "aru",
    7: "ezhu elu", 8: "ettu", 9: "onpatu ompatu onpathu", 10: "pattu", 11: "patinonru patinoru patinonnu",
    12: "pannirantu pannentu", 13: "patimunru", 14: "patinanku patinalu", 15: "patinaintu patinanju",
    16: "patinaru", 17: "patinezhu patinelu", 18: "patinettu", 19: "pattonpatu",
    20: "irupatu irupattu irupatti", 30: "muppatu muppattu muppatti", 40: "narpatu nappatu narpattu",
    50: "aimpatu ampatu aimpattu", 60: "arupatu arupattu", 70: "ezhupatu elupatu ezhupattu", 80: "enpatu enpattu",
    90: "tonnuru tonnurru", 100: "nuru nurru nurri nutti", 200: "irunuru irunurru irunurri",
    300: "munnuru munnurru", 400: "nanuru nanurru", 500: "ainuru ainurru ainnuru anjuru", 600: "arunuru arunurru",
    700: "ezhunuru ezhunurru", 800: "ennuru ennurru", 900: "tollayiram tollayirattu",
    1000: "ayiram ayirattu ayiratti", 100000: "latsam latsattu latcham", 10000000: "koti kotiyai",
}
_BOUND: dict[int, str] = {
    1: "onr or", 2: "irant rent", 3: "munr mun muv", 4: "nank nal", 5: "aint anj aiy", 6: "ar", 7: "ezh el", 8: "ett",
    9: "onpat", 10: "patin pati patt", 11: "patinor", 20: "irupat", 30: "muppat", 40: "narpat nappat",
    50: "aimpat ampat", 60: "arupat", 70: "ezhupat elupat", 80: "enpat", 100: "nurr", 200: "irunurr",
    300: "munnurr", 400: "nanurr", 500: "ainurr", 600: "arunurr", 700: "ezhunurr", 800: "ennurr", 900: "tollayirat",
    1000: "ayirat", 100000: "latsat",
}
_FORMS = sorted([(f, v, False) for v, fs in _FREE.items() for f in fs.split()]
                + [(f, v, True) for v, fs in _BOUND.items() for f in fs.split()], key=lambda x: -len(x[0]))
_TAMIL = re.compile(r"[஀-௿]")
_DEVANAGARI = re.compile(r"[ऀ-ॿ]")
_WORD = re.compile(r"[\w஀-௿ऀ-ॿ]+")
_ROUND = {100, 1000, 100000, 10000000}


def _tamil_parts(word: str) -> list[int] | None:
    """A Tamil word made only of number parts, or None."""
    text = tamil.transliterate(unicodedata.normalize("NFC", word))

    def split(rest: str, previous: str) -> list[int] | None:
        if not rest:
            return []
        if previous and rest[0] == previous[-1] and previous[-1] not in "aeiou":
            if (tail := split(rest[1:], "")) is not None:  # the doubled consonant of "muppat-t-ainthu"
                return tail
        for form, value, bound in _FORMS:
            if rest.startswith(form):
                after = rest[len(form):]
                if bound and not after:
                    continue
                if (tail := split(after, form)) is not None:
                    return [value] + tail
        return None

    return split(text, "")


def _parts(word: str) -> list[int | float] | None:
    if _TAMIL.search(word):
        return _tamil_parts(word)
    key = latin_of(word) if _DEVANAGARI.search(word) else word.lower()
    if key in MULTIPLIERS and key != "so":
        return [MULTIPLIERS[key]]
    if key in UNITS and key not in {"do", "so", "half", "quarter", "aadha", "adha", "sat", "ath", "che", "tin", "bis", "tera", "bara",
                                         "sola", "saath", "chah", "chha", "pone"}:
        return [UNITS[key]]
    return None


def _value(parts: list[int | float]) -> float:
    total = current = 0.0
    for v in parts:
        if v == 100 and 0 < current < 100:
            current *= 100
        elif v >= 1000 and v in _ROUND:
            total += (current or 1) * v
            current = 0
        else:
            current += v
    return total + current


def indian(value: float) -> str:
    """35763 -> 35,763; 123000 -> 1,23,000."""
    whole, _, cents = f"{value:.2f}".partition(".")
    head, tail = whole[:-3], whole[-3:]
    groups = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    text = ",".join(([head] if head else []) + groups + [tail]) if head or groups else tail
    return text if cents == "00" else f"{text}.{cents.rstrip('0')}"


def with_digits(text: str) -> str:
    """Write each run of spoken number words as digits, in Indian grouping."""
    words = list(_WORD.finditer(text))
    out, at, i = [], 0, 0
    while i < len(words):
        parts, j = [], i
        while j < len(words):
            found = _parts(words[j].group())
            gap = text[words[j - 1].end():words[j].start()] if j > i else ""
            if found is None or (j > i and gap.strip(" ")):
                break
            # "and" between English number words is part of the number
            parts += found
            j += 1
            if j < len(words) and words[j].group().lower() == "and" and j + 1 < len(words) and _parts(words[j + 1].group()):
                j += 1
        if j > i and not (len(parts) == 1 and parts[0] <= 1):  # "ஒரு", "one", "a": usually not a number
            out.append(text[at:words[i].start()] + indian(_value(parts)))
            at = words[j - 1].end()
            i = j
        else:
            i += 1
    out.append(text[at:])
    return "".join(out)
