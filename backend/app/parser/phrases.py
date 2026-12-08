"""Commands recognised from the words as spoken, before any other rule reads them.

A note may contain anything ("don't order sugar"), so it must be taken out first.
"""

import re
from typing import Optional

from .base import Intent

_FLAGS = re.IGNORECASE

NOTE = [re.compile(p, _FLAGS) for p in (
    r"^(?:please )?(?:leave|add|write|send|take)?\s*(?:a )?note(?: (?:to|for) (?:the )?(?:owner|admin|boss))?\s*(?:that\b|saying\b|[:,-])?\s*(.+)$",
    r"^(?:please )?tell (?:the )?(?:owner|admin|boss)(?: that)?\s*[:,-]?\s*(.+)$",
    r"^(?:malik|owner) ko (?:batao|bolo|bata do|bol do)(?: ki)?\s*[:,-]?\s*(.+)$",
    r"^(?:मालिक|ओनर) को (?:नोट|बताओ|बोलो|बता दो|बोल दो)(?: कि)?\s*[:,-]?\s*(.+)$",
    r"^नोट(?: करो| लिखो)?\s*[:,-]?\s+(.+)$",
    r"^(?:முதலாளியிடம்|ஓனரிடம்) (?:சொல்லு|சொல்லுங்கள்|சொல்)\s*[:,-]?\s*(.+)$",
    r"^குறிப்பு(?: எழுது)?\s*[:,-]?\s+(.+)$",
)]

CUSTOMER = [re.compile(p, _FLAGS) for p in (
    r"^(?:please )?(?:add|create|open)(?: a| an)?(?: new)? (?:customer|account(?: for)?)(?: named| called)?\s+(.+)$",
    r"^new customer\s+(.+)$",
    r"^(?:naya|nayi) (?:customer|grahak|khata)\s+(.+?)(?: (?:add karo|jodo))?$",
    r"^(?:नया|नए) (?:ग्राहक|कस्टमर|खाता)\s+(.+?)(?: (?:जोड़ो|जोड़ें))?$",
    r"^புதிய (?:வாடிக்கையாளர்|கஸ்டமர்)\s+(.+?)(?: (?:சேர்|சேர்க்கவும்))?$",
)]

PAGE_NAMES = {
    "home": "home", "dashboard": "dashboard", "डैशबोर्ड": "dashboard", "டாஷ்போர்டு": "dashboard", "speak": "bolo", "credit": "udhaar", "credit book": "udhaar", "customers": "udhaar",
    "products": "stock", "stock": "stock", "orders": "order", "restock": "order", "suppliers": "order",
    "accounts": "hisaab", "notes": "notes", "settings": "shabd",
    "होम": "home", "उधार": "udhaar", "सामान": "stock", "ऑर्डर": "order", "हिसाब": "hisaab", "नोट": "notes",
    "முகப்பு": "home", "கடன்": "udhaar", "பொருட்கள்": "stock", "ஆர்டர்": "order", "கணக்கு": "hisaab",
    "குறிப்புகள்": "notes",
}
_NAMES = "|".join(sorted(map(re.escape, PAGE_NAMES), key=len, reverse=True))
OPEN = [re.compile(p, _FLAGS) for p in (
    rf"^(?:please )?(?:open|show(?: me)?|go to)(?: the| my)? ({_NAMES})(?: page| screen)?$",
    rf"^({_NAMES}) (?:खोलो|खोलें|दिखाओ पेज|kholo|திற|திறக்கவும்)$",
)]


BILL = [(op, re.compile(p, _FLAGS)) for op, p in (
    ("read", r"^(?:please )?(?:repeat|read|read out|show|tell)(?: me)?(?: (?:the|my))? (?:list|bill|order|orders|items)(?: again| once more)?$"),
    ("read", r"^(?:list|bill|order) (?:dobara|phir se) (?:bolo|batao|sunao)$|^(?:लिस्ट|बिल) (?:दोबारा|फिर से) (?:बोलो|बताओ|सुनाओ)$|^(?:லிஸ்ட்|பட்டியல்|பில்)(?:ஐ|டை)? ?(?:திரும்ப|மறுபடி(?:யும்)?) (?:சொல்லு|சொல்லுங்கள்|படி)$"),
    ("done", r"^(?:that(?:'s| is|s) all|bill it|make the bill|finish(?: the)? bill|total(?: bill)?|bas itna(?: hi)?|बस इतना(?: ही)?|अवश्य बिल|அவ்வளவு ?தான்)$"),
    ("pay", r"^(?:(?:i am|i'm|im|he is|she is|they are|customer is) )?(?:paying|will pay)(?: now| it| full)?(?: (?:by |in )?(?P<mode>cash|upi|gpay|phonepe|paytm))?$"),
    ("pay", r"^(?:paise|cash) de (?:raha|rahi|rahe)(?: hai| hain| hoon)?$|^(?:காசு|பணம்) (?:தருகிறேன்|கொடுக்கிறேன்|தர்றேன்|குடுக்கறேன்)$"),
    ("account", r"^(?:please )?(?:add|put|write) (?:it |this |that |the bill )?(?:to|in|into|on) (?:(?:the|my|his|her|their) |(?P<name>.+?)(?:'s)? )?(?:account|khata|credit|tab)(?:[,\s]+(?P<phone>\d[\d\s-]{8,}\d))?$"),
    ("account", r"^(?:khate|khata) (?:mein|me) (?:likho|likh do|daal do)$|^(?:खाते में) (?:लिखो|डाल दो)$|^(?:கணக்குல|கணக்கில்) (?:சேர்|சேருங்க|எழுது|எழுதுங்க)$"),
    ("clear", r"^(?:clear|cancel|delete|drop) (?:the |this )?(?:bill|list)$"),
)]


def phrase_intent(text: str) -> Optional[Intent]:
    said = " ".join(text.split()).strip(" .!?।")
    for op, pattern in BILL:
        if found := pattern.match(said):
            groups = found.groupdict()
            mode = groups.get("mode")
            name = (groups.get("name") or "").strip()
            return Intent(type="bill", bill_op=op, confidence=0.9, phone=groups.get("phone"),
                          mode=None if not mode else "cash" if mode.lower() == "cash" else "upi",
                          customer=(name.title() if name.isascii() else name) or None)
    for pattern in NOTE:
        if found := pattern.match(said):
            return Intent(type="leave_note", note=found[1].strip()[:500], confidence=0.95)
    for pattern in CUSTOMER:
        if found := pattern.match(said):
            name, phone = found[1].strip(), None
            if number := re.search(r"[,\s]+(?:(?:mobile|phone)(?: number)?|number|मोबाइल|नंबर|எண்)?\s*(\+?\d[\d\s-]{8,}\d)$", name, _FLAGS):
                name, phone = name[:number.start()].strip(), re.sub(r"[\s-]", "", number[1])
            if name and len(name) <= 60 and not any(c.isdigit() for c in name):
                return Intent(type="add_customer", customer=name.title() if name.isascii() else name, phone=phone, confidence=0.9)
    for pattern in OPEN:
        if found := pattern.match(said):
            return Intent(type="open_page", page=PAGE_NAMES[found[1].lower()], confidence=0.95)
    return None
