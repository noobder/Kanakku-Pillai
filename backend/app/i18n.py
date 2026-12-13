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
    "otp_wait": {"en": "Wait 30 seconds before asking for another code.", "hi": "नया कोड माँगने से पहले 30 सेकंड रुकिए।",
                 "ta": "புதிய குறியீடு கேட்கும் முன் 30 விநாடி காத்திருங்கள்."},
    "otp_too_many": {"en": "Too many tries for this number. Try again in an hour.", "hi": "इस नंबर के लिए बहुत बार कोशिश हो गई। एक घंटे बाद फिर कोशिश करें।",
                     "ta": "இந்த எண்ணுக்கு அதிக முறை முயற்சி. ஒரு மணி நேரம் கழித்து முயலுங்கள்."},
    "otp_text": {"en": "{code} is your code to confirm your mobile number with {shop}. Do not share it with anyone else.",
                 "hi": "{shop} के साथ अपना मोबाइल नंबर पक्का करने का कोड {code} है। इसे किसी और को न बताएँ।",
                 "ta": "{shop} உடன் உங்கள் மொபைல் எண்ணை உறுதிசெய்யும் குறியீடு {code}. இதை வேறு யாரிடமும் சொல்லாதீர்கள்."},
    "otp_not_sent": {"en": "The code could not be sent. Check the SMS settings and try again.", "hi": "कोड नहीं भेजा जा सका। SMS की सेटिंग देखकर फिर कोशिश करें।",
                     "ta": "குறியீட்டை அனுப்ப முடியவில்லை. SMS அமைப்பைச் சரிபார்த்து மீண்டும் முயலுங்கள்."},
    "otp_expired": {"en": "The code has expired. Send a new one.", "hi": "कोड की समय-सीमा ख़त्म हो गई। नया कोड भेजिए।",
                    "ta": "குறியீட்டின் நேரம் முடிந்தது. புதியதை அனுப்புங்கள்."},
    "otp_wrong": {"en": "That code is not right.", "hi": "यह कोड सही नहीं है।", "ta": "இந்தக் குறியீடு சரியில்லை."},
    "otp_needed": {"en": "Check the mobile number first: send the code to it and type the code the customer gets.",
                   "hi": "पहले मोबाइल नंबर पक्का करें: उस पर कोड भेजिए और ग्राहक को मिला कोड लिखिए।",
                   "ta": "முதலில் மொபைல் எண்ணை உறுதிசெய்யுங்கள்: அதற்குக் குறியீட்டை அனுப்பி, வாடிக்கையாளருக்கு வந்த குறியீட்டை உள்ளிடுங்கள்."},
    "nothing_changed": {"en": "Nothing was changed.", "hi": "कुछ नहीं बदला।", "ta": "எதுவும் மாற்றப்படவில்லை."},
    "pay_too_big": {"en": "That is more than the shop owes {name} ({amount}).", "hi": "यह {name} के बकाया ({amount}) से ज़्यादा है।",
                    "ta": "இது {name} அவர்களுக்குக் கடை தர வேண்டியதை ({amount}) விட அதிகம்."},
    "discount_owner_only": {"en": "Only the owner or an admin can give a discount", "hi": "छूट सिर्फ़ मालिक या एडमिन दे सकते हैं",
                            "ta": "தள்ளுபடி உரிமையாளர் அல்லது நிர்வாகி மட்டுமே தர முடியும்"},
    "discount_too_big": {"en": "The discount is more than {name} owes ({amount})", "hi": "छूट {name} के बकाया ({amount}) से ज़्यादा है",
                         "ta": "தள்ளுபடி {name} செலுத்த வேண்டியதை ({amount}) விட அதிகம்"},
    "no_phone": {"en": "{name} has no mobile number saved", "hi": "{name} का मोबाइल नंबर सेव नहीं है",
                 "ta": "{name} அவர்களின் மொபைல் எண் சேமிக்கப்படவில்லை"},
    "pin_not_found": {"en": "This card is no longer on the board", "hi": "यह कार्ड अब बोर्ड पर नहीं है",
                      "ta": "இந்த அட்டை இப்போது பலகையில் இல்லை"},
    "msg_due": {"en": "Hello {name} 🙏\n{amount} is pending on your account{shop}. Please pay when convenient.\nThank you!",
                "hi": "नमस्ते {name} 🙏\n{shop_hi}आपका {amount} का उधार बाकी है। जब सुविधा हो, कृपया भुगतान कर दीजिए।\nधन्यवाद!",
                "ta": "வணக்கம் {name} 🙏\n{shop_ta}உங்கள் கணக்கில் {amount} பாக்கி உள்ளது. வசதிப்படும்போது செலுத்தவும்.\nநன்றி!"},
    "msg_settled": {"en": "Hello {name} 🙏\nYour account{shop} is fully settled. Thank you!",
                    "hi": "नमस्ते {name} 🙏\n{shop_hi}आपका खाता पूरा चुकता है। धन्यवाद!",
                    "ta": "வணக்கம் {name} 🙏\n{shop_ta}உங்கள் கணக்கு முழுவதும் தீர்ந்துவிட்டது. நன்றி!"},
    "msg_advance": {"en": "Hello {name} 🙏\nYou have {amount} in advance on your account{shop}. Thank you!",
                    "hi": "नमस्ते {name} 🙏\n{shop_hi}आपके खाते में {amount} एडवांस जमा है। धन्यवाद!",
                    "ta": "வணக்கம் {name} 🙏\n{shop_ta}உங்கள் கணக்கில் {amount} முன்பணமாக உள்ளது. நன்றி!"},
    "msg_discount": {"en": "Hello {name} 🙏\nWe have given you a discount of {amount}{shop}. Your balance is now {balance}.\nThank you!",
                     "hi": "नमस्ते {name} 🙏\n{shop_hi}आपको {amount} की छूट दी गई है। अब आपका बकाया {balance} है।\nधन्यवाद!",
                     "ta": "வணக்கம் {name} 🙏\n{shop_ta}உங்களுக்கு {amount} தள்ளுபடி கொடுக்கப்பட்டுள்ளது. இப்போது உங்கள் பாக்கி {balance}.\nநன்றி!"},
    "msg_bill": {"en": "Hello {name} 🙏\nYour bill{shop}, {date}:\n{lines}\nTotal: {total} ({how})\nYour balance now: {balance}\nThank you!",
                 "hi": "नमस्ते {name} 🙏\n{shop_hi}आपका बिल, {date}:\n{lines}\nकुल: {total} ({how})\nअब आपका बकाया: {balance}\nधन्यवाद!",
                 "ta": "வணக்கம் {name} 🙏\n{shop_ta}உங்கள் பில், {date}:\n{lines}\nமொத்தம்: {total} ({how})\nஇப்போது உங்கள் பாக்கி: {balance}\nநன்றி!"},
    "msg_statement": {"en": "Hello {name} 🙏\nYour account{shop}, latest entries:\n{lines}\nBalance now: {balance}\nThank you!",
                      "hi": "नमस्ते {name} 🙏\n{shop_hi}आपके खाते की ताज़ा एंट्री:\n{lines}\nअब बकाया: {balance}\nधन्यवाद!",
                      "ta": "வணக்கம் {name} 🙏\n{shop_ta}உங்கள் கணக்கின் சமீபத்திய பதிவுகள்:\n{lines}\nஇப்போது பாக்கி: {balance}\nநன்றி!"},
    "st_credit": {"en": "bought on credit", "hi": "उधार पर लिया", "ta": "கடனில் வாங்கியது"},
    "st_discount": {"en": "discount", "hi": "छूट", "ta": "தள்ளுபடி"},
    "st_none": {"en": "- no entries yet", "hi": "- अभी कोई एंट्री नहीं", "ta": "- இன்னும் பதிவுகள் இல்லை"},
    "bill_credit": {"en": "added to your account", "hi": "आपके खाते में जोड़ा", "ta": "உங்கள் கணக்கில் சேர்க்கப்பட்டது"},
    "bill_cash": {"en": "paid in cash", "hi": "नकद दिया", "ta": "ரொக்கமாகச் செலுத்தியது"},
    "bill_upi": {"en": "paid by UPI", "hi": "UPI से दिया", "ta": "UPI மூலம் செலுத்தியது"},
    "msg_contact": {"en": "\nQuestions? Call {owner}{phone}.", "hi": "\nकोई सवाल हो तो {owner}{phone} पर फ़ोन करें।",
                    "ta": "\nசந்தேகம் இருந்தால் {owner}{phone} எண்ணில் அழைக்கவும்."},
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
    "target_not_found": {"en": "Meaning not found", "hi": "मतलब नहीं मिला", "ta": "பொருள் விளக்கம் கிடைக்கவில்லை"},
    "not_allowed": {"en": "This request is not allowed", "hi": "यह अनुरोध मान्य नहीं है", "ta": "இந்தக் கோரிக்கை அனுமதிக்கப்படவில்லை"},
    "reset_off": {"en": "Records are protected. Demo reset is switched off.",
                  "hi": "रिकॉर्ड सुरक्षित हैं। डेमो रीसेट बंद है।",
                  "ta": "பதிவுகள் பாதுகாக்கப்பட்டுள்ளன. டெமோ மீட்டமைப்பு முடக்கப்பட்டுள்ளது."},
    "bad_name": {"en": "Type the customer's name.", "hi": "ग्राहक का नाम लिखिए।", "ta": "வாடிக்கையாளர் பெயரை எழுதுங்கள்."},
    "bad_phone": {"en": "That is not a valid phone number.", "hi": "यह फ़ोन नंबर सही नहीं है।",
                  "ta": "இது சரியான தொலைபேசி எண் அல்ல."},
    "name_taken": {"en": "A customer with this name already exists.", "hi": "इस नाम का ग्राहक पहले से है।",
                   "ta": "இந்தப் பெயரில் வாடிக்கையாளர் ஏற்கனவே உள்ளார்."},
    "sign_in": {"en": 'Please sign in again.', "hi": 'कृपया फिर से साइन इन करें।', "ta": 'மீண்டும் உள்நுழையவும்.'},
    "master_only": {"en": 'Only the master admin can do this.', "hi": 'यह केवल मास्टर एडमिन कर सकते हैं।', "ta": 'இதை முதன்மை நிர்வாகி மட்டுமே செய்ய முடியும்.'},
    "admin_only": {"en": "Only the owner or an admin can do this.", "hi": "यह काम सिर्फ़ मालिक या एडमिन कर सकते हैं।", "ta": "இதை உரிமையாளர் அல்லது அட்மின் மட்டுமே செய்ய முடியும்."},
    "empty_note": {"en": "The note is empty.", "hi": "नोट खाली है।", "ta": "குறிப்பு காலியாக உள்ளது."},
    "note_not_found": {"en": "Note not found.", "hi": "नोट नहीं मिला।", "ta": "குறிப்பு கிடைக்கவில்லை."},
    "phone_needed": {"en": "A 10 digit mobile number is needed.", "hi": "10 अंकों का मोबाइल नंबर चाहिए।", "ta": "10 இலக்க மொபைல் எண் தேவை."},
    "phone_taken": {"en": "This number already belongs to {name}.", "hi": "यह नंबर पहले से {name} का है।", "ta": "இந்த எண் ஏற்கனவே {name} உடையது."},
    "which_one": {"en": "There is more than one {name}. Choose by mobile number.", "hi": "{name} नाम के एक से ज़्यादा ग्राहक हैं। नंबर से चुनिए।", "ta": "{name} என்ற பெயரில் பலர் உள்ளனர். எண்ணால் தேர்ந்தெடுங்கள்."},
    "bad_username": {"en": 'Use your email, or a name without spaces (3 to 60 characters).', "hi": 'अपना ईमेल, या बिना स्पेस वाला अंग्रेज़ी नाम लिखिए (3 से 60 अक्षर)।', "ta": 'உங்கள் மின்னஞ்சல், அல்லது இடைவெளி இல்லாத ஆங்கிலப் பெயர் (3 முதல் 60 எழுத்துகள்).'},
    "username_taken": {"en": 'This username is already taken.', "hi": 'यह यूज़रनेम पहले से लिया हुआ है।', "ta": 'இந்தப் பயனர்பெயர் ஏற்கனவே உள்ளது.'},
    "too_many_requests": {"en": 'Too many requests are waiting for approval.', "hi": 'बहुत सारे अनुरोध मंज़ूरी का इंतज़ार कर रहे हैं।', "ta": 'பல கோரிக்கைகள் ஒப்புதலுக்குக் காத்திருக்கின்றன.'},
    "wrong_password": {"en": 'Wrong username or password.', "hi": 'यूज़रनेम या पासवर्ड गलत है।', "ta": 'பயனர்பெயர் அல்லது கடவுச்சொல் தவறு.'},
    "locked": {"en": 'Too many wrong tries. Wait a minute.', "hi": 'बहुत बार गलत कोशिश। एक मिनट रुकें।', "ta": 'பலமுறை தவறு. ஒரு நிமிடம் காத்திருக்கவும்.'},
    "waiting_approval": {"en": 'Your account is waiting for the master admin to approve it.', "hi": 'आपका खाता मास्टर एडमिन की मंज़ूरी का इंतज़ार कर रहा है।', "ta": 'உங்கள் கணக்கு முதன்மை நிர்வாகியின் ஒப்புதலுக்குக் காத்திருக்கிறது.'},
    "account_blocked": {"en": 'This account is not allowed to sign in.', "hi": 'इस खाते को साइन इन की अनुमति नहीं है।', "ta": 'இந்தக் கணக்குக்கு அனுமதி இல்லை.'},
    "user_not_found": {"en": 'User not found.', "hi": 'यूज़र नहीं मिला।', "ta": 'பயனர் கிடைக்கவில்லை.'},
    "master_protected": {"en": 'The master admin cannot be changed.', "hi": 'मास्टर एडमिन को बदला नहीं जा सकता।', "ta": 'முதன்மை நிர்வாகியை மாற்ற முடியாது.'},
    "bad_unit": {"en": 'Unknown unit: {unit}. Use kg, g, litre, packet or piece.', "hi": 'अनजान इकाई: {unit}। kg, g, litre, packet या piece लिखें।', "ta": 'தெரியாத அலகு: {unit}. kg, g, litre, packet அல்லது piece பயன்படுத்தவும்.'},
    "bad_product_name": {"en": 'The product needs a name.', "hi": 'सामान का नाम चाहिए।', "ta": 'பொருளுக்குப் பெயர் தேவை.'},
    "product_exists": {"en": '{name} is already in the list.', "hi": '{name} सूची में पहले से है।', "ta": '{name} ஏற்கனவே பட்டியலில் உள்ளது.'},
    "bad_file": {"en": 'This file could not be read. Use the Excel template or a CSV file.', "hi": 'फ़ाइल पढ़ी नहीं जा सकी। Excel टेम्पलेट या CSV इस्तेमाल करें।', "ta": 'கோப்பைப் படிக்க முடியவில்லை. Excel வார்ப்புரு அல்லது CSV பயன்படுத்தவும்.'},
    "missing_columns": {"en": 'The first row must have at least the columns Name and Price.', "hi": 'पहली पंक्ति में कम से कम Name और Price कॉलम चाहिए।', "ta": 'முதல் வரிசையில் Name, Price நெடுவரிசைகள் தேவை.'},
    "bad_number": {"en": 'A price or quantity is missing or not a number.', "hi": 'दाम या मात्रा गायब है या अंक नहीं है।', "ta": 'விலை அல்லது அளவு இல்லை, அல்லது எண் அல்ல.'},
    "twice_in_file": {"en": 'This product is in the file twice.', "hi": 'यह सामान फ़ाइल में दो बार है।', "ta": 'இந்தப் பொருள் கோப்பில் இருமுறை உள்ளது.'},
    "file_too_big": {"en": 'The file is too big (limit 1 MB).', "hi": 'फ़ाइल बहुत बड़ी है (सीमा 1 MB)।', "ta": 'கோப்பு மிகப் பெரியது (வரம்பு 1 MB).'},
    "bad_upi": {"en": 'That is not a valid UPI ID (like name@bank).', "hi": 'यह सही UPI ID नहीं है (जैसे name@bank)।', "ta": 'சரியான UPI ID அல்ல (name@bank போல).'},
    "order_locked": {"en": 'This order cannot be changed that way any more.', "hi": 'अब यह ऑर्डर ऐसे नहीं बदला जा सकता।', "ta": 'இந்த ஆர்டரை இனி இப்படி மாற்ற முடியாது.'},
    "rates_missing": {"en": 'Enter the rate of every product first.', "hi": 'पहले हर सामान का रेट भरें।', "ta": 'முதலில் ஒவ்வொரு பொருளின் விலையையும் உள்ளிடவும்.'},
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
