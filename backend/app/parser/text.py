"""Text normalisation.

The browser's "hi-IN" speech recognition returns Devanagari, while shop data is
stored in Latin script, so everything is converted to lowercase Latin first.
"""

import re
import unicodedata

from . import tamil
from .numbers import HINDI_0_99

# Exact spellings for command words and common goods, where plain
# transliteration would give an unhelpful result.
WORDS = {
    "उधार": "udhaar", "खाते": "khate", "खाता": "khata", "में": "mein", "मे": "mein",
    "का": "ka", "की": "ki", "के": "ke", "को": "ko", "ने": "ne", "से": "se", "है": "hai", "हैं": "hain",
    "लिखो": "likho", "लिख": "likh", "लिखें": "likho", "जोड़ो": "jodo", "जोड़": "jod",
    "दिए": "diye", "दिये": "diye", "दिया": "diya", "दो": "do", "दीजिए": "do",
    "जमा": "jama", "किए": "kiye", "किये": "kiye", "किया": "kiya", "चुकाए": "chukaye", "मिले": "mile",
    "कितना": "kitna", "कितनी": "kitni", "कितने": "kitne", "बाकी": "baaki", "बाक़ी": "baaki", "हिसाब": "hisaab",
    "बेचा": "becha", "बेचे": "beche", "बेची": "bechi", "बिका": "bika", "बिकी": "bika", "बिक्री": "bikri",
    "सोल्ड": "sold", "सेल": "sale", "बचा": "bacha", "बची": "bachi", "बचे": "bache", "स्टॉक": "stock", "स्टाक": "stock",
    "ऑर्डर": "order", "आर्डर": "order", "आडर": "order", "करो": "karo", "कर": "kar", "करें": "karo",
    "मंगाओ": "mangao", "मंगवाओ": "mangwao", "मँगाओ": "mangao",
    "आज": "aaj", "कमाया": "kamaya", "कमाई": "kamai", "बताओ": "batao", "बताइए": "batao",
    "और": "aur", "किलो": "kilo", "केस": "case", "पेटी": "peti", "पैकेट": "packet", "लीटर": "litre",
    "ग्राम": "gram", "दर्जन": "dozen", "रुपये": "rupaye", "रुपए": "rupaye", "रुपया": "rupaye", "रूपये": "rupaye",
    "जी": "ji", "भाई": "bhai", "मम्मी": "mummy", "पापा": "papa",
    "हाँ": "haan", "हां": "haan", "हा": "ha", "नहीं": "nahi", "नही": "nahi", "ना": "na",
    # numbers
    "एक": "ek", "तीन": "teen", "चार": "char", "पांच": "paanch", "पाँच": "paanch", "छह": "chhe", "छः": "chhe",
    "छे": "chhe", "सात": "saat", "आठ": "aath", "नौ": "nau", "दस": "das", "बीस": "bees", "पच्चीस": "pachees",
    "तीस": "tees", "चालीस": "chalees", "पचास": "pachaas", "साठ": "saath", "सत्तर": "sattar", "अस्सी": "assi",
    "नब्बे": "nabbe", "सौ": "sau", "हज़ार": "hazaar", "हजार": "hazaar", "लाख": "lakh",
    "आधा": "aadha", "डेढ़": "dedh", "ढाई": "dhai",
    # goods
    "मैगी": "maggi", "पारले": "parle", "पार्ले": "parle", "चीनी": "cheeni", "चावल": "chawal", "आटा": "atta",
    "दूध": "doodh", "नमक": "namak", "प्याज": "pyaaz", "प्याज़": "pyaaz", "कांदा": "kanda", "चाय": "chai",
    "पत्ती": "patti", "तेल": "tel", "दाल": "dal", "साबुन": "sabun", "ब्रेड": "bread", "सर्फ": "surf",
    "सर्फ़": "surf", "कोलगेट": "colgate", "लाइफबॉय": "lifebuoy", "टाटा": "tata", "अमूल": "amul",
}

_DEVANAGARI_0_99 = (
    "शून्य एक दो तीन चार पांच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस "
    "बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस "
    "तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस "
    "चालीस इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास "
    "पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ "
    "साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर "
    "सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी "
    "अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी "
    "नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे"
).split()
assert len(_DEVANAGARI_0_99) == len(HINDI_0_99) == 100
WORDS.update(zip(_DEVANAGARI_0_99, HINDI_0_99))
WORDS.update({"दाम": "price", "रेट": "price", "कीमत": "price", "भाव": "price", "नया": "naya", "सामान": "saman",
              "आया": "aaya", "आये": "aaye", "आए": "aaye"})
WORDS.update({"साढ़े": "saade", "साढे": "saade", "सवा": "sava", "पौने": "paune", "पाव": "paav",
              "मत": "mat", "कुल": "kul", "टोटल": "total"})

_CONSONANTS = {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n", "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "f", "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r", "ल": "l", "व": "v",
    "श": "sh", "ष": "sh", "स": "s", "ह": "h",
}
_VOWELS = {"अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au",
           "ऋ": "ri", "ऑ": "o"}
_MATRAS = {"ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "े": "e", "ै": "ai", "ो": "o", "ौ": "au",
           "ृ": "ri", "ॉ": "o", "ॅ": "e"}
_VIRAMA = "्"
_NUKTA = "़"
_NASALS = {"ं", "ँ"}
_DIGITS = {ord(d): str(i) for i, d in enumerate("०१२३४५६७८९")}
_DEVANAGARI = re.compile(r"[ऀ-ॿ]")

_WORD_MAP = {unicodedata.normalize("NFD", k): v for k, v in WORDS.items()}


def transliterate(word: str) -> str:
    """Rough Devanagari -> Latin, good enough for fuzzy name matching."""
    word = unicodedata.normalize("NFD", word)
    if word in _WORD_MAP:
        return _WORD_MAP[word]
    chars = [c for c in word if c != _NUKTA]
    out: list[str] = []
    for i, char in enumerate(chars):
        nxt = chars[i + 1] if i + 1 < len(chars) else ""
        if char in _CONSONANTS:
            out.append(_CONSONANTS[char])
            # Inherent "a", dropped before a vowel sign, a virama, or at word end.
            if nxt and nxt not in _MATRAS and nxt != _VIRAMA:
                out.append("a")
        elif char in _VOWELS:
            out.append(_VOWELS[char])
        elif char in _MATRAS:
            out.append(_MATRAS[char])
        elif char in _NASALS:
            out.append("m" if nxt in {"प", "ब", "भ", "म"} else "n")
    return "".join(out)


def normalize(text: str) -> str:
    """Lowercase Latin words and plain digits, separated by single spaces."""
    text = unicodedata.normalize("NFC", text).translate(_DIGITS).lower()
    text = re.sub(r"n['’]t\b", "nt", text)  # don't -> dont
    text = re.sub(r"(?<=[a-z])['’]s\b", "", text)  # Gupta's -> gupta
    text = re.sub(r"(?<=\d),(?=\d)", "", text)  # 1,25,000 -> 125000
    text = re.sub(r"₹|\brs\.?(?=\s*\d)", " ", text)
    text = re.sub(r"(?<!\d)\.|\.(?!\d)", " ", text)  # keep decimal points only
    text = re.sub(r"[^\w.ऀ-ॣ஀-௿]+", " ", text)  # also splits "parle-g"
    text = re.sub(r"(?<=\d)(?=[a-zऀ-ॿ஀-௿])", " ", text)  # "5kg" -> "5 kg"
    tokens = [transliterate(t) if _DEVANAGARI.search(t) else t for t in tamil.convert(text.split())]
    return " ".join(t for t in tokens if t)
