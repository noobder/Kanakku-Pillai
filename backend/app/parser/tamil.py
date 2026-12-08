"""Tamil support for the offline parser.

Tamil speech arrives in Tamil script, with case endings glued to words
("ரமேஷுக்கு" = "to Ramesh"). Command words and goods are mapped to the same
Latin tokens the Hindi rules use. Names are matched by a sound "skeleton",
because Tamil writes g/k, d/t and b/p with the same letter.
"""

import re
import unicodedata

TAMIL = re.compile(r"[஀-௿]")


def _table(spec: dict[str, str]) -> dict[str, str]:
    """{"latin tokens": "word word"} -> {word: "latin tokens"}"""
    return {unicodedata.normalize("NFC", w): latin for latin, words in spec.items() for w in words.split()}


WORDS = _table({
    # credit and payment
    "udhaar": "கடன் கடனாக கடனா பற்று",
    "khate": "கணக்கில் கணக்கில கணக்குல கணக்கிலே",
    "hisaab": "கணக்கு",
    "likho": "எழுது எழுதுங்க எழுதவும் எழுதிக்கோ சேர் சேருங்க சேர்க்கவும் போடு போடுங்க கொடுத்தேன் குடுத்தேன்",
    "mat likho": "எழுதாதே எழுதாதீங்க எழுதாத சேர்க்காதே சேர்க்காதீங்க போடாதே போடாதீங்க",
    "paid": "கொடுத்தார் கொடுத்தாங்க கொடுத்தாரு குடுத்தார் குடுத்தாங்க குடுத்தாரு செலுத்தினார் செலுத்தினாங்க "
            "கட்டினார் கட்டினாங்க கட்டிட்டாங்க தந்தார் தந்தாங்க வந்தது",
    "baaki": "பாக்கி பாக்கித்தொகை நிலுவை தரணும் தரவேண்டும் தர வேண்டியது",
    # sales and stock
    "becha": "விற்றேன் விற்றோம் வித்தேன் வித்தோம் விற்றது வித்துச்சு விற்கப்பட்டது",
    "bikri": "விற்பனை",
    "stock": "ஸ்டாக் இருப்பு",
    "bacha": "மீதி மிச்சம் பாக்கியிருக்கு",
    "hai": "இருக்கு இருக்கிறது உள்ளது இருக்குது",
    "kitna": "எவ்வளவு எத்தனை",
    "order": "ஆர்டர் ஆடர்",
    "karo": "பண்ணு பண்ணுங்க செய் செய்யுங்க செய்யவும்",
    "mangao": "வாங்கு வாங்குங்க அனுப்பச்சொல்",
    # summary and small words
    "aaj": "இன்று இன்னைக்கு இன்னிக்கு இன்றைக்கு இன்றைய",
    "kamaya": "சம்பாதித்தேன் சம்பாதிச்சேன் வருமானம் சம்பாத்தியம்",
    "batao": "சொல்லு சொல்லுங்க சொல்லவும் காட்டு காட்டுங்க",
    "aur": "மற்றும் அப்புறம்",
    "total": "மொத்தம் மொத்த",
    "ji": "ஜி அவர்கள்",
    "bhai": "அண்ணா அண்ணே",
    "rupaye": "ரூபாய் ரூபா ரூ",
    "kilo": "கிலோ", "gram": "கிராம்", "packet": "பாக்கெட் பாக்கெட்டு", "case": "கேஸ் பெட்டி",
    "litre": "லிட்டர்", "dozen": "டஜன்", "piece": "பீஸ்",
    "haan": "ஆம் ஆமா ஆமாம் சரி ஓகே",
    "nahi": "இல்லை இல்ல வேண்டாம் வேணாம் கேன்சல்",
    # common names whose Tamil spelling differs too much to match by sound
    "lakshmi": "லட்சுமி லக்ஷ்மி",
    "price": "விலை ரேட்",
    "naya": "புதிய", "product": "பொருள்", "aaya": "வந்திருக்கு வரவு",
    # goods
    "maggi": "மேகி மாகி", "parle": "பார்லே பார்லி", "cheeni": "சர்க்கரை சீனி சக்கரை",
    "chawal": "அரிசி", "doodh": "பால்", "namak": "உப்பு", "atta": "ஆட்டா கோதுமைமாவு மாவு", "pyaaz": "வெங்காயம்",
    "tel": "எண்ணெய் எண்ணை", "dal": "பருப்பு", "chai": "டீ தேயிலை", "patti": "தூள்", "sabun": "சோப்பு சோப்",
    "bread": "பிரெட் ரொட்டி", "surf": "சர்ஃப்", "colgate": "கோல்கேட்", "lifebuoy": "லைஃப்பாய்", "tata": "டாடா",
    "amul": "அமுல்",
})

NUMBERS = {w: float(v) for w, v in _table({
    "1": "ஒன்று ஒண்ணு ஒரு", "2": "இரண்டு ரெண்டு", "3": "மூன்று மூணு", "4": "நான்கு நாலு", "5": "ஐந்து அஞ்சு",
    "6": "ஆறு", "7": "ஏழு", "8": "எட்டு", "9": "ஒன்பது", "10": "பத்து", "11": "பதினொன்று பதினொண்ணு",
    "12": "பன்னிரண்டு பன்னெண்டு", "15": "பதினைந்து பதினஞ்சு", "20": "இருபது இருபத்து இருபத்தி",
    "25": "இருபத்தைந்து இருபத்தஞ்சு", "30": "முப்பது முப்பத்து முப்பத்தி", "40": "நாற்பது நாப்பது நாற்பத்து",
    "50": "ஐம்பது அம்பது ஐம்பத்து ஐம்பத்தி", "60": "அறுபது அறுபத்து", "70": "எழுபது எழுபத்து",
    "75": "எழுபத்தைந்து எழுபத்தஞ்சு", "80": "எண்பது எண்பத்து", "90": "தொண்ணூறு",
    "100": "நூறு நூற்றி நூத்தி நூற்று", "200": "இருநூறு இருநூற்றி இருநூத்தி",
    "300": "முன்னூறு முந்நூறு முன்னூற்றி முன்னூத்தி", "400": "நானூறு நானூற்றி நானூத்தி",
    "500": "ஐநூறு ஐந்நூறு அஞ்சூறு ஐநூற்றி ஐநூத்தி", "600": "அறுநூறு அறுநூற்றி", "700": "எழுநூறு எழுநூற்றி",
    "800": "எண்ணூறு எண்ணூற்றி", "900": "தொள்ளாயிரம் தொள்ளாயிரத்து",
    "1000": "ஆயிரம் ஆயிரத்து ஆயிரத்தி", "2000": "இரண்டாயிரம் ரெண்டாயிரம்", "3000": "மூவாயிரம்",
    "4000": "நாலாயிரம் நான்காயிரம்", "5000": "ஐயாயிரம் அஞ்சாயிரம்", "100000": "லட்சம்",
    "0.5": "அரை", "0.25": "கால்", "1.5": "ஒன்றரை ஒன்னரை", "2.5": "இரண்டரை ரெண்டரை",
}).items()}

# A word starting like this is a number we do not know: better no amount than a wrong one.
_NUMBER_STEMS = tuple(unicodedata.normalize("NFC", s) for s in
                      ("இருபத்", "முப்பத்", "நாற்பத்", "ஐம்பத்", "அறுபத்", "எழுபத்", "எண்பத்", "பதின", "பதினெ"))

# Case endings, longest first, with the Hindi particle that means the same.
_SUFFIXES = [(unicodedata.normalize("NFC", s), particle) for s, particle in (
    ("வுக்கு", "ko"), ("ிற்கு", "ko"), ("ுக்கு", "ko"), ("க்கு", "ko"),
    ("விடம்", "se"), ("ிடம்", "se"), ("கிட்ட", "se"), ("வோட", "ka"), ("ோட", "ka"),
    ("வுடைய", "ka"), ("ுடைய", "ka"), ("வின்", "ka"), ("ின்", "ka"),
)]

_CONSONANTS = dict(zip("கஙசஞடணதநபமயரலவழளறனஜஷஸஹ",
                       "k ng s nj t n t n p m y r l v zh l r n j sh s h".split()))
_VOWELS = dict(zip("அஆஇஈஉஊஎஏஐஒஓஔ", "a a i i u u e e ai o o au".split()))
_SIGNS = dict(zip("ாிீுூெேைொோௌ", "a i i u u e e ai o o au".split()))
_VIRAMA = "்"


def transliterate(word: str) -> str:
    chars = unicodedata.normalize("NFC", word)
    out: list[str] = []
    for i, char in enumerate(chars):
        nxt = chars[i + 1] if i + 1 < len(chars) else ""
        if char in _CONSONANTS:
            out.append(_CONSONANTS[char])
            if nxt not in _SIGNS and nxt != _VIRAMA:
                out.append("a")
        elif char in _VOWELS:
            out.append(_VOWELS[char])
        elif char in _SIGNS:
            out.append(_SIGNS[char])
    return "".join(out)


def skeleton(latin: str) -> str:
    """Spelling-independent form of a name: "Gupta" and "குப்தா" both give "kupt"."""
    s = latin.lower()
    for old, new in (("ksh", "ts"), ("x", "ts"), ("sh", "s"), ("zh", "l"), ("th", "t"), ("dh", "t"), ("bh", "p"),
                     ("ph", "p"), ("kh", "k"), ("gh", "k"), ("ch", "s"), ("aa", "a"), ("ee", "i"), ("oo", "u")):
        s = s.replace(old, new)
    s = s.translate(str.maketrans("gdbcwf", "ktpsvp"))
    s = s[:1] + s[1:].replace("h", "")
    s = re.sub(r"(.)\1+", r"\1", s)
    return re.sub(r"[aiu]+$", "", s)


def stems(word: str) -> list[tuple[str, str | None]]:
    """The word as spoken, then with each possible case ending removed."""
    options: list[tuple[str, str | None]] = [(word, None)]
    for suffix, particle in _SUFFIXES:
        if word.endswith(suffix) and len(word) > len(suffix) + 1:
            options.append((word[:-len(suffix)], particle))
    return options


def _word(word: str) -> list[str]:
    """One Tamil word -> Latin tokens, using only the word itself."""
    for stem, particle in stems(word):
        if stem in WORDS:
            return WORDS[stem].split() + ([particle] if particle else [])
    for stem, particle in stems(word)[1:]:
        if particle == "ko":  # "மோகனுக்கு": an unknown person
            return [transliterate(stem).rstrip("a") or transliterate(stem), particle]
    return [transliterate(word)]


def _format(value: float) -> str:
    return str(int(value)) if value == int(value) else str(value)


def convert(tokens: list[str]) -> list[str]:
    """Replace Tamil tokens with Latin ones; add up runs of Tamil number words."""
    out: list[str] = []
    total = last = None

    def flush():
        nonlocal total, last
        if total is not None:
            out.append(_format(total))
        total = last = None

    for token in tokens:
        if not TAMIL.search(token):
            flush()
            out.append(token)
        elif token in NUMBERS:
            value = NUMBERS[token]
            if total is None:
                total = last = value
            elif value >= 100 and 0 < last < 100 and last < value:  # "இரண்டு ஆயிரம்" = 2 x 1000
                total += last * value - last
                last = value
            else:
                total += value
                last = value
        elif token.startswith(_NUMBER_STEMS):
            total = last = None
            out.append("unclearnumber")
        else:
            flush()
            out.extend(_word(token))
    flush()
    return out


def resolve_names(text: str, names: list[str]) -> str:
    """Rewrite Tamil spellings of known names into the stored Latin spelling."""
    if not TAMIL.search(text):
        return text
    by_sound: dict[str, set[str]] = {}
    for name in names:
        for part in re.findall(r"[a-z]+", name.lower()):
            if len(part) >= 3:
                by_sound.setdefault(skeleton(part), set()).add(part)

    def replace(match: re.Match) -> str:
        word = unicodedata.normalize("NFC", match.group())
        if word in NUMBERS or any(stem in WORDS for stem, _ in stems(word)):
            return word
        for stem, particle in stems(word):
            sound = skeleton(transliterate(stem))
            found = by_sound.get(sound, set()) if len(sound) >= 3 else set()
            if len(found) == 1:  # never guess between two people
                return " ".join([next(iter(found)), *([particle] if particle else [])])
        return word

    return re.sub(r"[஀-௿]+", replace, unicodedata.normalize("NFC", text))
