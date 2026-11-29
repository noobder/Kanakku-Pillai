"""Messages the API sends back, in English, Hindi and Tamil.

The frontend says which language it wants with the Accept-Language header.
"""

from typing import Optional

from fastapi import Header

LANGUAGES = ("en", "hi", "ta")


def language_of(header: Optional[str]) -> str:
    code = (header or "").strip().lower()[:2]
    return code if code in LANGUAGES else "en"


def get_lang(accept_language: Optional[str] = Header(default=None)) -> str:
    return language_of(accept_language)


MESSAGES: dict[str, dict[str, str]] = {
    "customer_not_found": {"en": "Customer not found", "hi": "ग्राहक नहीं मिला", "ta": "வாடிக்கையாளர் கிடைக்கவில்லை"},
    "no_khata": {"en": "There is no account with this name", "hi": "इस नाम का कोई खाता नहीं है",
                 "ta": "இந்தப் பெயரில் கணக்கு இல்லை"},
    "item_not_found": {"en": "Item not found", "hi": "सामान नहीं मिला", "ta": "பொருள் கிடைக்கவில்லை"},
    "not_enough_stock": {"en": "Only {qty} {unit} of {item} in stock", "hi": "{item} का स्टॉक सिर्फ़ {qty} {unit} है",
                         "ta": "{item} இருப்பு {qty} {unit} மட்டுமே"},
    "wrong_unit": {"en": "{item} is sold in {unit}, not {asked}", "hi": "{item} {unit} में बिकता है, {asked} में नहीं",
                   "ta": "{item} {unit} கணக்கில் விற்கப்படுகிறது, {asked} அல்ல"},
    "order_not_found": {"en": "Order not found", "hi": "ऑर्डर नहीं मिला", "ta": "ஆர்டர் கிடைக்கவில்லை"},
    "nobody_owes": {"en": "Nobody has any pending credit", "hi": "किसी का उधार बाकी नहीं है",
                    "ta": "யாருக்கும் கடன் பாக்கி இல்லை"},
    "payer_unmatched": {"en": "'{name}' did not match any account", "hi": "'{name}' किसी खाते से मेल नहीं खाया",
                        "ta": "'{name}' எந்தக் கணக்குடனும் பொருந்தவில்லை"},
    "word_empty": {"en": "The word is empty", "hi": "शब्द खाली है", "ta": "சொல் காலியாக உள்ளது"},
    "word_reserved": {"en": "That is a command word. Choose another one.", "hi": "यह कमांड का शब्द है, दूसरा शब्द चुनिए",
                      "ta": "அது கட்டளைச் சொல். வேறு சொல்லைத் தேர்ந்தெடுக்கவும்."},
    "target_not_found": {"en": "Meaning not found", "hi": "मतलब नहीं मिला", "ta": "பொருள் விளக்கம் கிடைக்கவில்லை"},
    "word_not_found": {"en": "Word not found", "hi": "शब्द नहीं मिला", "ta": "சொல் கிடைக்கவில்லை"},
    "not_allowed": {"en": "This request is not allowed", "hi": "यह अनुरोध मान्य नहीं है", "ta": "இந்தக் கோரிக்கை அனுமதிக்கப்படவில்லை"},
    "reset_off": {"en": "Records are protected. Demo reset is switched off.",
                  "hi": "रिकॉर्ड सुरक्षित हैं। डेमो रीसेट बंद है।",
                  "ta": "பதிவுகள் பாதுகாக்கப்பட்டுள்ளன. டெமோ மீட்டமைப்பு முடக்கப்பட்டுள்ளது."},
    "bad_name": {"en": "Type the customer's name.", "hi": "ग्राहक का नाम लिखिए।", "ta": "வாடிக்கையாளர் பெயரை எழுதுங்கள்."},
    "bad_phone": {"en": "That is not a valid phone number.", "hi": "यह फ़ोन नंबर सही नहीं है।",
                  "ta": "இது சரியான தொலைபேசி எண் அல்ல."},
    "name_taken": {"en": "A customer with this name already exists.", "hi": "इस नाम का ग्राहक पहले से है।",
                   "ta": "இந்தப் பெயரில் வாடிக்கையாளர் ஏற்கனவே உள்ளார்."},
    "bad_data": {"en": "Invalid data: {problems}", "hi": "गलत जानकारी: {problems}", "ta": "தவறான தகவல்: {problems}"},
}

UNITS = {
    "hi": {"kg": "किलो", "g": "ग्राम", "litre": "लीटर", "packet": "पैकेट", "piece": "पीस", "case": "पेटी", "dozen": "दर्जन"},
    "ta": {"kg": "கிலோ", "g": "கிராம்", "litre": "லிட்டர்", "packet": "பாக்கெட்", "piece": "பீஸ்", "case": "பெட்டி",
           "dozen": "டஜன்"},
}

ORDER_MESSAGE = {
    "en": "Hello {name},\nOur order:\n{lines}\nPlease send it soon. Thank you.",
    "hi": "नमस्ते {name},\nहमारा ऑर्डर:\n{lines}\nकृपया जल्दी भेज दीजिए। धन्यवाद।",
    "ta": "வணக்கம் {name},\nஎங்கள் ஆர்டர்:\n{lines}\nதயவுசெய்து விரைவில் அனுப்பவும். நன்றி.",
}


def unit_name(unit: str, lang: str) -> str:
    return UNITS.get(lang, {}).get(unit, unit)


def tr(lang: str, key: str, **values) -> str:
    return MESSAGES[key][lang].format(**values)
