"""Offline parser: keywords + number words + fuzzy name matching."""

import re

from . import tamil
from .base import Intent, OrderLine, Parser, ShopContext
from .phrases import phrase_intent
from .matching import HONORIFICS, apply_shop_words, customer_keys, find_entities, item_keys
from .numbers import MULTIPLIERS, UNITS, is_number, replace_number_words
from .text import normalize

CONFIRM_PHRASES = {"haan", "ha", "han", "hanji", "haan ji", "haanji", "ji haan", "yes", "yes please", "ok", "okay",
                   "theek hai", "thik hai", "confirm", "sahi hai", "kar do", "haan kar do", "yeah", "yep", "yes confirm"}
CANCEL_PHRASES = {"nahi", "nahin", "nai", "na", "no", "cancel", "cancel karo", "mat karo", "rehne do", "nahi karna",
                  "ji nahi", "nope", "dont", "do not"}

ORDER_WORDS = {"order", "mangwao", "mangao", "mangwa", "manga", "mangana", "mangwana"}
SALE_WORDS = {"becha", "beche", "bechi", "bech", "bik", "bika", "biki", "bike", "sold", "sell", "sale"}
CREDIT_WORDS = {"udhaar", "udhar", "udhhar", "khate", "khata", "khaate", "khaata", "credit", "likho", "likh",
                "likhna", "jodo", "jod", "chadha", "chadhao", "udhari"}
# These always mean the customer is paying the shop back.
PAID_WORDS = {"jama", "chukaye", "chukaya", "chuka", "wapas", "lautaye", "lautaya", "paid", "payment", "received"}
GAVE_WORDS = {"diye", "diya", "diy", "de", "mile", "mila", "aaye", "aaya", "gave", "gives"}
BALANCE_WORDS = {"baaki", "baki", "bakaya", "hisaab", "hisab", "balance", "kitna", "udhaar", "udhar", "khata", "khate"}
STOCK_WORDS = {"stock", "bacha", "bachi", "bache", "bachaa", "kitna", "kitni", "kitne", "left", "maal"}
WRITE_WORDS = {"likho", "likh", "likhna", "jodo", "jod", "chadha", "chadhao"}
NEGATIONS = {"mat", "nahi", "nahin", "nai", "not", "dont", "never"}  # not "na": "likh do na" is a request
# Chatter around a command; never part of a name.
FILLERS = {"arre", "arey", "are", "accha", "acha", "achha", "yaar", "zara", "jara", "sun", "suno", "phir", "bhi",
           "to", "toh", "yeh", "ye", "woh", "wo", "usne", "uska", "unka", "unhone", "naam", "jaldi", "ab", "sirf",
           "bas", "kal", "din", "mahine", "saman", "samaan", "saaman", "ration", "karwa", "karva", "karke",
           "dijiye", "wapis", "lo", "le", "rupaiya", "rupiya", "rupya", "account", "bill", "kul"}
ENGLISH_BALANCE = {"owe", "owes", "pending", "due", "outstanding"}
ENGLISH_STOCK = {"have", "remaining"}
ENGLISH_SUMMARY = {"earn", "earned", "earnings"}
ENGLISH_WORDS = {"add", "added", "give", "on", "a", "an", "account", "from", "i", "me", "my", "we", "what", "show",
                 "tell", "does", "did", "back", "money", "amount", "there", "todays", "new", "all", "got", "at",
                 "pay", "pays", "yesterday", "unclearnumber"}
PRICE_WORDS = {"price", "rate", "daam", "dam", "bhav", "kimat", "keemat"}
ARRIVED_WORDS = {"aaya", "aaye", "aya", "aayi", "received", "arrived", "restock", "restocked", "came"}
SETTING_WORDS = {"set", "update", "change", "badlo", "badal", "rakho", "karo", "kar", "make"}
ASKING_WORDS = {"kitna", "kitni", "kitne", "how", "much", "many", "what", "batao"}
NEW_PRODUCT = re.compile(r"^(?:add )?(?:a )?(?:new|naya|nayi) (?:product|item|saman|samaan) (?P<name>.+?)"
                         r"(?: (?:price|rate|daam) (?P<price>\d+(?:\.\d+)?)(?: (?:rupaye|rupees|rs))?)?"
                         r"(?: (?:stock|quantity|qty) (?P<qty>\d+(?:\.\d+)?)(?: (?P<unit>[a-z]+))?)?(?: add)?(?: karo)?$")
RUPEE_WORDS = {"rupaye", "rupay", "rupees", "rupee", "rupaiya", "rupiya", "rupya"}
SUMMARY_WORDS = {"hisaab", "hisab", "kamaya", "kamai", "kamaaya", "summary", "bikri", "sale", "sales", "report"}

UNIT_WORDS = {
    "kilo": "kg", "kg": "kg", "kgs": "kg", "kilogram": "kg", "gram": "g", "grams": "g", "gm": "g",
    "case": "case", "cases": "case", "peti": "case", "carton": "case", "dibba": "case",
    "packet": "packet", "packets": "packet", "pkt": "packet", "pack": "packet",
    "litre": "litre", "liter": "litre", "litres": "litre", "ltr": "litre",
    "piece": "piece", "pieces": "piece", "pc": "piece", "dozen": "dozen", "darjan": "dozen", "bori": "case",
}

# Words that are never part of a customer or item name.
KEYWORDS = (
    ORDER_WORDS | SALE_WORDS | CREDIT_WORDS | PAID_WORDS | GAVE_WORDS | BALANCE_WORDS | STOCK_WORDS | SUMMARY_WORDS
    | set(UNIT_WORDS) | FILLERS | NEGATIONS
    | ENGLISH_BALANCE | ENGLISH_STOCK | ENGLISH_SUMMARY | ENGLISH_WORDS
    | PRICE_WORDS | ARRIVED_WORDS | SETTING_WORDS
    | {"ka", "ki", "ke", "ko", "ne", "se", "mein", "me", "main", "par", "pe", "hai", "hain", "tha", "kar", "karo",
       "karna", "karein", "kiye", "kiya", "do", "dena", "aur", "and", "aaj", "today", "batao", "bataiye", "bata",
       "dikhao", "rupaye", "rupay", "rupees", "rupee", "rs", "kya", "abhi", "wala", "wale", "total", "mera",
       "meri", "hamara", "price", "please", "the", "of", "how", "much", "many", "is", "in", "for", "to", "paise",
       "paisa", "upi", "cash", "liya", "liye", "gaya", "gaye", "naya", "nayi"}
)


BILL_ADD = re.compile(r"^(?:the )?customer (?:wants|needs|asks for|is asking for|is buying|took)\b|^(?:new )?bill\b"
                      r"|\b(?:to|in) the (?:bill|list)$|\bbill (?:mein|me) (?:jodo|daalo|likho)$|பில்(?:லில்|ல) (?:சேர்|போடு)", re.IGNORECASE)
BILL_REMOVE = re.compile(r"^(?:please )?(?:remove|take out|drop)\b(?!.*\bproduct\b)|\b(?:hata do|nikal do)$|(?:எடுத்துடு|நீக்கு)$", re.IGNORECASE)
BILL_SET = re.compile(r"^(?:please )?(?:change|make)\b(?!.*\b(?:price|stock|rate)\b)", re.IGNORECASE)


def bill_op(text: str) -> str | None:
    """Words that only make sense about the list a customer is buying from."""
    said = " ".join(text.split()).strip(" .!?।")
    return next((op for op, pattern in (("add", BILL_ADD), ("remove", BILL_REMOVE), ("set", BILL_SET))
                 if pattern.search(said)), None)


class RuleParser(Parser):
    def parse(self, text: str, context: ShopContext) -> Intent:
        if direct := phrase_intent(text):
            return direct
        # Tamil spellings of known names first, then everything to Latin.
        names = [c.name for c in context.customers] + [i.name for i in context.items]
        clean = normalize(tamil.resolve_names(text, names))
        if not clean:
            return Intent()
        spoken = clean.split()
        collapsed = " ".join(w for i, w in enumerate(spoken) if i == 0 or w != spoken[i - 1])  # "haan haan"
        if collapsed in CONFIRM_PHRASES:
            return Intent(type="confirm", confidence=1.0)
        if collapsed in CANCEL_PHRASES:
            return Intent(type="cancel", confidence=1.0)

        clean = apply_shop_words(clean, context)
        tokens = replace_number_words(clean.split())
        words = set(tokens)

        blocked = KEYWORDS | set(UNITS) | set(MULTIPLIERS)
        blocked.discard("so")
        items = find_entities(tokens, item_keys(context.items), blocked, False)
        item_positions = {i for m in items for i in range(m.start, m.end)}
        # Do not read an item name ("parle ji") as a customer.
        remaining = ["aur" if i in item_positions else t for i, t in enumerate(tokens)]
        customers = find_entities(remaining, customer_keys(context.customers), blocked, True)

        item_names = {i.id: i for i in context.items}
        customer_names = {c.id: c.name for c in context.customers}
        item = item_names[items[0].id] if items else None
        customer = None
        if customers and not self._has_extra_name(remaining, customers[0], blocked):
            customer = customer_names[customers[0].id]
        # A number word we could not read: ask again rather than record part of it.
        amount = None if "unclearnumber" in words else self._amount(tokens, item_positions)
        has_number = any(is_number(t) for t in tokens)

        def money_intent(kind: str) -> Intent:
            name = customer or self._unknown_name(tokens, blocked, item_positions)
            goods, money = {}, amount
            if kind == "add_credit" and item:
                # "2 Maggi" is a quantity, not two rupees; "50 rupaye ka cheeni" is money, not 50 kilos.
                rupees = bool(words & {"rupee", "rupees", "rupaye", "rupay", "rupya", "rupiya", "rs", "rupaiye"})
                qty, unit = self._quantity(tokens, 0, len(tokens))
                if not (rupees and qty == amount):
                    goods = {"item": item.name, "qty": qty, "unit": unit}
                    if qty == amount:
                        money = None  # priced from the product list
            return Intent(type=kind, customer=name, amount=money, **goods,
                          confidence=0.95 if customer else 0.6 if name else 0.3)

        def balance_intent() -> Intent:
            name = customer or self._unknown_name(tokens, blocked, item_positions)
            return Intent(type="check_balance", customer=name, confidence=0.9 if customer else 0.4)

        # "udhaar mat likho" must never record anything.
        if words & NEGATIONS and (has_number or words & (ORDER_WORDS | SALE_WORDS | PAID_WORDS | WRITE_WORDS)):
            return Intent()

        product = self._product_command(tokens, words, item, amount, customer)
        if product:
            return product

        if items and (op := bill_op(text)):
            lines = self._order_lines(tokens, items, item_names)
            if lines and (op != "set" or any(is_number(t) for t in tokens)):
                return Intent(type="bill", bill_op=op, items=lines, confidence=0.9)

        if words & ORDER_WORDS:
            lines = self._order_lines(tokens, items, item_names)
            if lines:
                return Intent(type="place_order", items=lines, item=lines[0].item, qty=lines[0].qty,
                              unit=lines[0].unit, confidence=0.95)
            return Intent(type="place_order", confidence=0.3)

        summary_words = SUMMARY_WORDS | ENGLISH_SUMMARY | ({"sell", "sold"} if words & {"today", "aaj", "todays"} else set())
        summary_asked = words & summary_words and not customer and not item and amount is None
        if summary_asked and (words & (ENGLISH_SUMMARY | {"aaj", "today", "kamaya", "kamai", "kamaaya", "summary", "bikri", "report", "todays"})
                              or words & {"batao", "bataiye"}):
            return Intent(type="daily_summary", confidence=0.95)

        if words & SALE_WORDS and item:
            qty, unit = self._quantity(tokens, 0, len(tokens))
            return Intent(type="record_sale", item=item.name, qty=qty, unit=unit, confidence=0.95)

        if amount is not None:
            if words & PAID_WORDS:
                return money_intent("record_payment")
            if "ne" in words and words & GAVE_WORDS:
                return money_intent("record_payment")  # "Ramesh ne 200 diye"
            if words & (CREDIT_WORDS | {"owes", "owe", "add", "added"}) or "ko" in words:
                return money_intent("add_credit")
            if words & GAVE_WORDS:
                return money_intent("record_payment")

        asking = words & ({"kitna", "baaki", "baki", "hisaab", "hisab", "balance", "much"} | ENGLISH_BALANCE)
        if amount is None and customer and not asking and (words & (WRITE_WORDS | {"add", "udhari"}) or has_number
                                                           or "unclearnumber" in words):
            return money_intent("add_credit")  # the app asks "kitne rupaye?"

        if (amount is None and not customer and not item and words & {"udhaar", "udhar"}
                and words & {"aaj", "total", "kul"}):
            return Intent(type="daily_summary", confidence=0.8)

        if item and words & (STOCK_WORDS | ENGLISH_STOCK) and not customer:
            return Intent(type="stock_check", item=item.name, confidence=0.95)

        if amount is None and words & (BALANCE_WORDS | ENGLISH_BALANCE):
            if customer:
                return balance_intent()
            if words & {"stock", "bacha", "bachi", "bache"}:
                return Intent(type="stock_check", item=self._unknown_name(tokens, blocked, set()), confidence=0.3)
            if self._unknown_name(tokens, blocked, item_positions) and words & {"baaki", "baki", "hisaab", "hisab"}:
                return balance_intent()
            if words & {"hisaab", "hisab"}:
                return Intent(type="daily_summary", confidence=0.7)

        return Intent()

    def _product_command(self, tokens, words, item, amount, customer) -> Intent | None:
        """New product, stock arrived, stock correction, new price."""
        new = NEW_PRODUCT.match(" ".join(tokens))
        if new:
            return Intent(type="add_product", item=new["name"].title(),
                          price=float(new["price"]) if new["price"] else None,
                          qty=float(new["qty"]) if new["qty"] else None,
                          unit=UNIT_WORDS.get(new["unit"] or ""), confidence=0.9)
        numbers = [float(t) for t in tokens if is_number(t)]
        if not item or not numbers or customer or words & (SALE_WORDS | ORDER_WORDS | ASKING_WORDS | {"udhaar", "udhar"}):
            return None
        qty, unit = self._quantity(tokens, 0, len(tokens))
        if words & PRICE_WORDS:
            return Intent(type="set_price", item=item.name, price=numbers[-1], confidence=0.9)
        if words & ARRIVED_WORDS or ({"add", "stock"} <= words):
            return Intent(type="add_stock", item=item.name, qty=qty, unit=unit, confidence=0.9)
        if "stock" in words and words & SETTING_WORDS:
            return Intent(type="set_stock", item=item.name, qty=qty, unit=unit, confidence=0.9)
        return None

    @staticmethod
    def _has_extra_name(tokens: list[str], match, blocked: set[str]) -> bool:
        """True for "Mohan Sharma": a word next to the match belongs to the name too."""
        for index in (match.start - 1, match.end):
            if 0 <= index < len(tokens):
                word = tokens[index]
                if not (word in blocked or word in HONORIFICS or word in UNITS or is_number(word)):
                    return True
        return False

    @staticmethod
    def _amount(tokens: list[str], item_positions: set[int]) -> float | None:
        """The rupee figure, skipping quantities like "2 packet" or "2 maggi"."""
        money = []
        for i, token in enumerate(tokens):
            if not is_number(token):
                continue
            following = tokens[i + 1] if i + 1 < len(tokens) else ""
            if following in RUPEE_WORDS:
                return float(token)
            if following not in UNIT_WORDS and i + 1 not in item_positions:
                money.append(float(token))
        return money[0] if money else None

    @staticmethod
    def _unknown_name(tokens: list[str], blocked: set[str], item_positions: set[int]) -> str | None:
        """Whatever is left after removing keywords and numbers: a new customer's name."""
        left = [t for i, t in enumerate(tokens)
                if i not in item_positions and t not in blocked and not is_number(t) and t not in UNITS]
        if not left or all(t in HONORIFICS for t in left) or len(left) > 4:
            return None
        return " ".join(w if w == "ji" else w.title() for w in left)

    @staticmethod
    def _quantity(tokens: list[str], start: int, end: int) -> tuple[float, str | None]:
        qty = next((float(t) for t in tokens[start:end] if is_number(t)), 1.0)
        unit = next((UNIT_WORDS[t] for t in tokens[start:end] if t in UNIT_WORDS), None)
        return qty, unit

    def _order_lines(self, tokens, matches, item_names) -> list[OrderLine]:
        """Pair each item with the quantity spoken closest to it.

        Hinglish puts the quantity before the item ("10 kilo cheeni") or after
        it ("Parle-G ke 2 case"), so look between neighbouring items and "aur".
        """
        lines: list[OrderLine] = []
        used: set[int] = set()
        for index, match in enumerate(matches):
            low = matches[index - 1].end if index else 0
            high = matches[index + 1].start if index + 1 < len(matches) else len(tokens)
            for i in range(low, match.start):
                if tokens[i] == "aur":
                    low = i + 1
            for i in range(match.end, high):
                if tokens[i] == "aur":
                    high = i
                    break
            before = [i for i in range(match.start - 1, low - 1, -1) if is_number(tokens[i]) and i not in used]
            after = [i for i in range(match.end, high) if is_number(tokens[i]) and i not in used]
            position = before[0] if before else after[0] if after else None
            qty, unit = 1.0, None
            if position is not None:
                used.add(position)
                qty = float(tokens[position])
                if position + 1 < len(tokens):
                    unit = UNIT_WORDS.get(tokens[position + 1])
            lines.append(OrderLine(item=item_names[match.id].name, qty=qty, unit=unit))
        return lines
