"""Hindi (and a few English) number words: "paanch sau" -> 500."""

import re

# Standard spellings of 0-99, in order. Hindi has a separate word for each.
HINDI_0_99 = (
    "shunya ek do teen chaar paanch chhah saat aath nau das gyarah barah terah chaudah pandrah solah satrah atharah unnis "
    "bees ikkees baees teis chaubees pachees chhabbees sattaees atthaees untees "
    "tees ikattees battees taintees chauntees paintees chhattees saintees adtees untalees "
    "chaalees iktalees bayalees taintalees chauvalees paintalees chhiyalees saintalees adtalees unchaas "
    "pachaas ikyavan baavan tirpan chauvan pachpan chhappan sattavan atthavan unsath "
    "saath iksath baasath tirsath chaunsath painsath chhiyasath sadsath adsath unhattar "
    "sattar ikhattar bahattar tihattar chauhattar pachhattar chhihattar satattar athattar unasi "
    "assi ikyasi bayasi tirasi chaurasi pachasi chhiyasi sattasi atthasi navasi "
    "nabbe ikyanve baanve tiranve chauranve pachanve chhiyanve sattanve atthanve ninyanve"
).split()

# "saade teen sau" = 3.5 x 100, "sava sau" = 1.25 x 100, "paune do sau" = 1.75 x 100
MODIFIERS = {"saade": 0.5, "sade": 0.5, "sadhe": 0.5, "saadhe": 0.5, "sava": 0.25, "sawa": 0.25,
             "paune": -0.25, "pone": -0.25}
# "paav" is a quarter only before a measure; on its own it can mean bread.
QUARTER = {"paav", "pav", "pao"}
_MEASURES = {"kilo", "kg", "litre", "liter", "ltr"}

UNITS: dict[str, float] = {
    **{word: value for value, word in enumerate(HINDI_0_99)},
    "shunya": 0, "zero": 0,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17,
    "eighteen": 18, "nineteen": 19, "half": 0.5, "quarter": 0.25,
    "ek": 1, "one": 1,
    "do": 2, "two": 2,
    "teen": 3, "tin": 3, "three": 3,
    "char": 4, "chaar": 4, "four": 4,
    "paanch": 5, "panch": 5, "paach": 5, "five": 5,
    "chhe": 6, "chhah": 6, "chah": 6, "che": 6, "chha": 6, "six": 6,
    "saat": 7, "sat": 7, "seven": 7,
    "aath": 8, "ath": 8, "eight": 8,
    "nau": 9, "nine": 9,
    "das": 10, "dus": 10, "ten": 10,
    "gyarah": 11, "gyara": 11,
    "barah": 12, "baarah": 12, "bara": 12,
    "terah": 13, "tera": 13,
    "chaudah": 14, "chauda": 14,
    "pandrah": 15, "pandra": 15,
    "solah": 16, "sola": 16,
    "satrah": 17, "satra": 17,
    "atharah": 18, "athara": 18,
    "unnis": 19,
    "bees": 20, "bis": 20, "twenty": 20,
    "pachees": 25, "pachis": 25, "pacchis": 25,
    "tees": 30, "thirty": 30,
    "paintees": 35,
    "chalees": 40, "chalis": 40, "forty": 40,
    "paintalis": 45,
    "pachaas": 50, "pachas": 50, "fifty": 50,
    "saath": 60, "sixty": 60,
    "sattar": 70, "seventy": 70,
    "pachattar": 75,
    "assi": 80, "eighty": 80,
    "nabbe": 90, "ninety": 90,
    # Fractions used in shops
    "aadha": 0.5, "adha": 0.5, "dedh": 1.5, "derh": 1.5, "dhai": 2.5,
}

MULTIPLIERS = {"sau": 100, "so": 100, "hundred": 100, "hazaar": 1000, "hazar": 1000,
               "hajar": 1000, "thousand": 1000, "lakh": 100000, "laakh": 100000}

# "likh do", "kar do": here "do" means "give / please do", not the number two.
_VERBS_BEFORE_DO = {"likh", "likho", "kar", "karo", "jod", "daal", "dal", "bhej", "de", "laga", "chadha", "mangwa", "manga", "bech", "karwa"}

_NUMERIC = re.compile(r"^\d+(\.\d+)?$")


def is_number(token: str) -> bool:
    return bool(_NUMERIC.match(token))


def format_number(value: float) -> str:
    return str(int(value)) if value == int(value) else str(value)


ENGLISH_TENS = {"twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"}
ENGLISH_ONES = {"one", "two", "three", "four", "five", "six", "seven", "eight", "nine"}
_ENGLISH = ENGLISH_TENS | ENGLISH_ONES | {"ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
                                          "seventeen", "eighteen", "nineteen"}


def _value_of(tokens: list[str], i: int) -> float | None:
    token = tokens[i]
    if token == "do":  # also the English verb: "how much do I have", "do not add"
        before = tokens[i - 1] if i > 0 else ""
        after = tokens[i + 1] if i + 1 < len(tokens) else ""
        if before in {"how", "much", "many", "what", "money", "does"} or after in {"not", "i", "you", "we", "they"}:
            return None
    if token == "do" and i > 0 and tokens[i - 1] in _VERBS_BEFORE_DO:
        return None
    if token == "saath" and i > 0 and tokens[i - 1] in {"ke", "ek"} and not _next_is_multiplier(tokens, i):
        return None  # "ke saath" = "along with"
    if is_number(token):
        return float(token)
    return UNITS.get(token)


def _next_is_multiplier(tokens: list[str], i: int) -> bool:
    return i + 1 < len(tokens) and tokens[i + 1] in MULTIPLIERS


def replace_number_words(tokens: list[str]) -> list[str]:
    """Collapse runs of number words into single digit tokens.

    "paanch sau" -> "500", "do hazaar paanch sau" -> "2500", "ek sau bees" -> "120".
    "so" only counts as "hundred" right after a number.
    """
    out: list[str] = []
    i = 0
    n = len(tokens)
    while i < n:
        token = tokens[i]
        if token in QUARTER and i + 1 < n and tokens[i + 1] in _MEASURES:
            out.append("0.25")
            i += 1
            continue
        delta = 0.0
        if token in MODIFIERS and i + 1 < n:
            if _value_of(tokens, i + 1) is not None or tokens[i + 1] in MULTIPLIERS:
                delta = MODIFIERS[token]
                i += 1
                token = tokens[i]
            elif MODIFIERS[token] > 0:
                out.append(format_number(1 + MODIFIERS[token]))  # "sava kilo"
                i += 1
                continue
        first = _value_of(tokens, i)
        starts_with_multiplier = token in MULTIPLIERS and token != "so"
        if first is None and not starts_with_multiplier:
            out.append(token)
            i += 1
            continue

        total = 0.0
        current = 0.0
        used_multiplier = False
        if first is not None:
            current = first + delta
            i += 1
        elif delta:
            current = 1 + delta  # "sava sau"
        while i < n:
            word = tokens[i]
            if word == "and" and used_multiplier and i + 1 < n and tokens[i + 1] in _ENGLISH:
                i += 1  # "five hundred and twenty"
                continue
            if word in ENGLISH_ONES and tokens[i - 1] in ENGLISH_TENS:  # "twenty five"
                current += UNITS[word]
                i += 1
                continue
            if word in MULTIPLIERS:
                factor = MULTIPLIERS[word]
                if factor == 100:
                    current = (current or 1) * 100
                else:
                    total += (current or 1) * factor
                    current = 0
                used_multiplier = True
                i += 1
                continue
            # Only add smaller parts after "sau"/"hazaar": "do teen" stays two numbers.
            value = _value_of(tokens, i)
            if value is not None and used_multiplier and value < 100 and not _next_item_qty(tokens, i):
                current += value
                i += 1
                continue
            break
        out.append(format_number(total + current))
    return out


def _next_item_qty(tokens: list[str], i: int) -> bool:
    """ "paanch sau do" — a trailing "do" is the imperative "give", not +2."""
    return tokens[i] == "do" and i == len(tokens) - 1
