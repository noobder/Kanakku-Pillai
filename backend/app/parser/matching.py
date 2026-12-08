"""Fuzzy matching of customer and item names (rapidfuzz)."""

import re
from dataclasses import dataclass

from rapidfuzz import fuzz

from .base import CustomerRef, ItemRef, ShopContext
from .text import normalize

HONORIFICS = {"ji", "jee", "bhai", "bhaiya", "sahab", "saheb", "sir", "aunty", "uncle", "madam"}
THRESHOLD = 82
# Stricter for people: "Rakesh" must not become "Ramesh".
CUSTOMER_THRESHOLD = 85


@dataclass
class Match:
    id: int
    start: int
    end: int  # exclusive
    score: float


def _compact(tokens: list[str], strip_honorifics: bool) -> str:
    if strip_honorifics:
        tokens = [t for t in tokens if t not in HONORIFICS] or tokens
    joined = "".join(tokens)
    if strip_honorifics and len(tokens) == 1:
        joined = re.sub(r"^(.{4,}?)(ji|jee)$", r"\1", joined)  # "sharmaji" -> "sharma"
    return joined


def customer_keys(customers: list[CustomerRef]) -> list[tuple[str, int]]:
    """Full name, plus first name / surname when only one customer has it."""
    keys: list[tuple[str, int]] = []
    parts_owner: dict[str, set[int]] = {}
    for c in customers:
        tokens = [t for t in normalize(c.name).split() if t not in HONORIFICS]
        if not tokens:
            continue
        keys.append((_compact(tokens, True), c.id))
        if len(tokens) > 1:
            for part in (tokens[0], tokens[-1]):
                parts_owner.setdefault(part, set()).add(c.id)
    keys += [(part, next(iter(ids))) for part, ids in parts_owner.items() if len(ids) == 1]
    return keys


def item_keys(items: list[ItemRef]) -> list[tuple[str, int]]:
    keys: list[tuple[str, int]] = []
    for item in items:
        for name in [item.name, *item.aliases]:
            tokens = normalize(name).split()
            if tokens:
                keys.append(("".join(tokens), item.id))
    return keys


def _score(candidate: str, key: str, person: bool = False) -> float:
    if candidate == key:
        return 100
    # Short words ("dal", "tea") must match exactly or they match everything.
    if min(len(candidate), len(key)) <= 3:
        return 0
    score = fuzz.ratio(candidate, key)
    if person and (score < CUSTOMER_THRESHOLD or candidate[0] != key[0]):
        return 0
    return score


def find_entities(tokens: list[str], keys: list[tuple[str, int]], blocked: set[str],
                  strip_honorifics: bool, max_words: int = 4) -> list[Match]:
    """All non-overlapping names mentioned in `tokens`, in spoken order."""
    found: list[Match] = []
    for size in range(1, max_words + 1):
        for start in range(len(tokens) - size + 1):
            window = tokens[start:start + size]
            if any(t in blocked or t.replace(".", "").isdigit() for t in window):
                continue
            if strip_honorifics and window[0] in HONORIFICS:
                continue
            candidate = _compact(window, strip_honorifics)
            best_score, best_id = 0.0, None
            for key, ident in keys:
                score = _score(candidate, key, strip_honorifics)
                if score > best_score:
                    best_score, best_id = score, ident
            if best_id is not None and best_score >= THRESHOLD:
                found.append(Match(best_id, start, start + size, best_score))

    # Best score wins; on a tie the longer phrase wins ("chai patti" over "chai").
    found.sort(key=lambda m: (-m.score, -(m.end - m.start), m.start))
    chosen: list[Match] = []
    for match in found:
        if all(match.end <= other.start or match.start >= other.end for other in chosen):
            chosen.append(match)
    return sorted(chosen, key=lambda m: m.start)


def _match_name(name: str, keys: list[tuple[str, int]], strip_honorifics: bool) -> int | None:
    tokens = normalize(name).split()
    if not tokens:
        return None
    whole = _compact(tokens, strip_honorifics)
    best_score, best_id = max(((_score(whole, key, strip_honorifics), ident) for key, ident in keys),
                              key=lambda pair: pair[0], default=(0, None))
    if best_score >= THRESHOLD:
        return best_id
    if strip_honorifics:
        return None  # a person's whole name must match: "Mohan Sharma" is not "Sharma ji"
    matches = find_entities(tokens, keys, set(), strip_honorifics)
    return max(matches, key=lambda m: m.score).id if matches else None


def match_customer(name: str, context: ShopContext) -> CustomerRef | None:
    for word in context.shop_words:
        if word.target_type == "customer" and normalize(word.word) == normalize(name):
            name = word.target_name
    ident = _match_name(name, customer_keys(context.customers), True)
    return next((c for c in context.customers if c.id == ident), None)


def namesakes(name: str, context: ShopContext) -> list[CustomerRef]:
    """Everyone who could be meant, when that is more than one person."""
    wanted = [t for t in normalize(name).split() if t not in HONORIFICS]
    if not wanted:
        return []
    words = lambda c: [t for t in normalize(c.name).split() if t not in HONORIFICS]
    same = [c for c in context.customers if words(c) == wanted]
    if len(wanted) == 1:  # "Akash" could be Akash Kumar or Akash M
        same = [c for c in context.customers if words(c)[:1] == wanted]
    return same if len(same) > 1 else []


def match_item(name: str, context: ShopContext) -> ItemRef | None:
    for word in context.shop_words:
        if word.target_type == "item" and normalize(word.word) == normalize(name):
            name = word.target_name
    ident = _match_name(name, item_keys(context.items), False)
    return next((i for i in context.items if i.id == ident), None)


def apply_shop_words(text: str, context: ShopContext) -> str:
    """Replace the owner's nicknames and local words with real names.

    `text` must already be normalized. Longest phrases are replaced first.
    """
    for word in sorted(context.shop_words, key=lambda w: -len(normalize(w.word))):
        pattern = normalize(word.word)
        if pattern:
            text = re.sub(rf"(?<!\S){re.escape(pattern)}(?!\S)", normalize(word.target_name), text)
    return text
