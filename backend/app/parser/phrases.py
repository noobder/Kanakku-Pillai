"""Commands recognised from the words as spoken, before any other rule reads them.

A note may contain anything ("don't order sugar"), so it must be taken out first.
"""

import re
from typing import Optional

from .base import Intent, OrderLine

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
    "accounts": "hisaab", "notes": "notes", "settings": "shabd", "product": "stock", "order": "order",
    "products page": "stock", "orders page": "order", "dashboard page": "dashboard",
    "board": "board", "planning board": "board", "notice board": "board", "analysis": "board", "planning": "board",
    "sales": "hisaab", "sales data": "hisaab", "credit list": "udhaar", "my notes": "notes",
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


_TELL = r"(?P<notify>,? (?:and|&) (?:send|tell|message|inform|whatsapp|notify)\b.*)?"
DISCOUNT = [re.compile(p, _FLAGS) for p in (
    rf"^(?:please )?give (?P<name>[^\d,]+?) (?:a )?(?:discount of )?(?:rs\.? ?|₹ ?)?(?P<amount>\d+(?:\.\d+)?)(?: rupees?| rs)? discount{_TELL}$",
    rf"^(?:please )?give (?:a )?(?:rs\.? ?|₹ ?)?(?P<amount>\d+(?:\.\d+)?)(?: rupees?| rs)? discount (?:to|for) (?P<name>[^\d,]+?){_TELL}$",
    rf"^(?:please )?give (?:a )?discount of (?:rs\.? ?|₹ ?)?(?P<amount>\d+(?:\.\d+)?)(?: rupees?| rs)? (?:to|for) (?P<name>[^\d,]+?){_TELL}$",
)]
STATEMENT = [re.compile(p, _FLAGS) for p in (
    r"^(?:please )?send (?P<name>[^\d]+?)(?:'s)? (?:the )?(?:details of (?:what|the products) (?:he|she|they) (?:bought|purchased)|purchase details|purchases|statement|account details|bill details)(?: on whatsapp)?$",
    r"^(?:please )?send (?:the )?(?:purchase details|purchases|statement|account details|bill details|details of (?:the )?(?:products|purchases)) to (?P<name>[^\d]+?)(?: on whatsapp)?$",
)]
MESSAGE = [re.compile(p, _FLAGS) for p in (
    r"^(?:please )?send (?:a )?(?:payment )?(?:reminder|message|msg|whatsapp(?: message)?|whatsapp reminder) to (?P<name>[^\d]+?)$",
    r"^(?:please )?(?:remind|message|whatsapp) (?P<name>[^\d]+?)(?: (?:on|by) whatsapp)?(?: about (?:his|her|their|the) (?:dues|balance|account|payment))?$",
)]
EDIT_NUMBER = [re.compile(p, _FLAGS) for p in (
    r"^(?:please )?(?:change|update|set|correct|add) (?P<name>[^\d]+?)(?:'s| ka| ki)? (?:mobile |phone )?number(?: to| as| is)? (?P<phone>\+?\d[\d\s-]{8,}\d)$",
    r"^(?P<name>[^\d]+?)(?:'s| ka| ki) (?:new )?(?:mobile |phone )?number (?:is )?(?P<phone>\+?\d[\d\s-]{8,}\d)(?: hai)?(?:,? (?:update|change|save) (?:karo|kar do|it))?$",
)]
PIN = re.compile(r"^(?:please )?pin (?:the |a |my )?(?P<what>.+?)(?: (?:on|to) (?:the |my )?(?:planning |notice )?board)?$", _FLAGS)
PIN_WORDS = [("this", "screen"), ("screen", "screen"), ("that", "screen"), ("it", "screen"),
             ("slow", "slow_products"), ("top product", "top_products"), ("best", "top_products"),
             ("product", "top_products"), ("payment", "payment_split"), ("cash", "payment_split"),
             ("upi", "payment_split"), ("flow", "credit_flow"), ("month", "credit_flow"), ("owe", "top_credit"),
             ("due", "top_credit"), ("credit", "top_credit"), ("news", "news"), ("note", "note"), ("sale", "sales_trend")]

# Asking to see figures: they go on the big screen. Checked before OPEN, so "show sales" shows the sales.
_SEE = r"^(?:please )?(?:(?:can you |could you )?(?:show|display|list|bring up|put up|pull up)(?: me)?|i want to see|let me see|give me|see)?\s*(?:the |my |all |all the )?"
_ON_SCREEN = r"(?: (?:on|in) (?:the )?(?:screen|board|planning board))?$"
SHOW = [(view, re.compile(_SEE + p + _ON_SCREEN, _FLAGS)) for view, p in (
    ("sales_by_month", r"(?:monthly sales|sales (?:by|per|of each|for each|every) month|month ?wise sales|sales month ?wise|sales of (?:the |this )?year|yearly sales)"),
    ("sales_by_day", r"(?:daily sales|sales (?:by|per|of each|for each|every) day|day ?wise sales|sales data|sales|sales (?:of|for) (?:the )?last (?:30|thirty) days|last (?:30|thirty) days(?:'s)? sales)"),
    ("credit_by_month", r"(?:monthly credit|credit (?:of|for) this month|this month'?s credit|credit (?:by|per) month|month ?wise credit|monthly (?:list|details|udhaar))"),
    ("customers", r"(?:customer list|list of (?:all )?customers|customers list|all customers|customers with (?:their )?balances?|everyone'?s balances?)"),
    ("products", r"(?:product list|list of (?:all )?products|products list|all products)"),
    ("workers", r"(?:workers|employees|staff|team|my team|my workers|my employees)(?: (?:list|details|activity|report|performance|data))?"),
    ("income_expense", r"(?:(?:this month'?s |monthly )?(?:income (?:and|&|vs\.?|versus) expenses?|income expenses?|incomes? and expenditures?|expenses? and income|income statement|income and expense statement|profit and loss|profit (?:&|n) loss|p ?& ?l|p and l|profit|loss|expenses?|spending|kharcha|aay vyay|munafa|labh)(?: statement| report| account| sheet)?(?: (?:for|of) (?:this|the) month| this month)?)"),
)]
PERSON = [re.compile(_SEE + p + _ON_SCREEN, _FLAGS) for p in (
    r"(?:full )?(?:details|account|khata|history|statement) (?:of|for|about) (?P<name>[^\d,]+?)",
    r"(?P<name>[^\d,]+?)'s (?:full )?(?:details|account|khata|history|statement)",
)]


SUPPLIER = re.compile(
    r"^(?:please )?add (?:a |the )?(?:new )?(?:sales ?person|sales ?man|salesman|supplier|distributor|dealer|agent|wholesaler)"
    r"(?: named| called)? (?P<name>[^,\d]+?)"
    r"(?:,? (?:phone |mobile |number |with number |with phone )?(?P<phone>\+?\d[\d\s-]{8,}\d))?"
    r"(?:,? (?:for|who (?:sells|supplies|brings|gives)|supplies|supplying|selling|brings) (?P<items>.+))?$", _FLAGS)


def _named(name: str) -> str:
    name = re.sub(r"^(?:to|for) ", "", name.strip(), flags=re.I).removesuffix("'s").strip()
    return name.title() if name.isascii() else name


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
    if found := SUPPLIER.match(said):
        goods = [g.strip() for g in re.split(r",|\band\b|&", found["items"] or "") if g.strip()]
        return Intent(type="add_supplier", customer=_named(found["name"]), confidence=0.9,
                      phone=re.sub(r"[\s-]", "", found["phone"]) if found["phone"] else None,
                      items=[OrderLine(item=g, qty=1) for g in goods])
    for pattern in DISCOUNT:
        if found := pattern.match(said):
            return Intent(type="give_discount", customer=_named(found["name"]), amount=float(found["amount"]),
                          notify=bool(found["notify"]), confidence=0.9)
    for pattern in EDIT_NUMBER:
        if found := pattern.match(said):
            return Intent(type="edit_customer", customer=_named(found["name"]), phone=re.sub(r"[\s-]", "", found["phone"]),
                          confidence=0.9)
    for pattern in STATEMENT:
        if found := pattern.match(said):
            return Intent(type="send_message", customer=_named(found["name"]), note="purchases", confidence=0.9)
    for pattern in MESSAGE:
        if found := pattern.match(said):
            return Intent(type="send_message", customer=_named(found["name"]), confidence=0.9)
    if found := PIN.match(said):
        what = found["what"].lower()
        chart = next((kind for word, kind in PIN_WORDS if re.search(r"\b" + re.escape(word), what)), None)
        if chart:
            topic = re.sub(r"\bnews\b|\babout\b|\bon\b", " ", what).strip() if chart == "news" else None
            return Intent(type="pin", chart=chart, note=" ".join((topic or "").split()) or None, confidence=0.9)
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
    for view, pattern in SHOW:
        if pattern.match(said):
            return Intent(type="show", chart=view, confidence=0.9)
    for pattern in PERSON:
        if found := pattern.match(said):
            name = _named(found["name"])
            # A name is one to three words: "add 500 to Ramesh's account" is credit, not a request to see it.
            if len(name.split()) <= 3 and name.split()[0].lower() not in ("my", "the", "shop", "today", "sales", "add", "give", "put", "write", "record", "credit"):
                return Intent(type="show", chart="customer", customer=name, confidence=0.9)
    for pattern in OPEN:
        if found := pattern.match(said):
            return Intent(type="open_page", page=PAGE_NAMES[found[1].lower()], confidence=0.95)
    return None
