"""The same shop commands in English, Hindi (Devanagari) and Tamil."""

from urllib.parse import unquote

import pytest

from app.parser import parse_command
from app.parser.tamil import skeleton, transliterate


def facts(intent):
    return (intent.type, intent.customer, intent.item, intent.amount)


@pytest.mark.parametrize("text,expected", [
    # English
    ("Add 520 credit to Ramesh", ("add_credit", "Ramesh Kumar", None, 520)),
    ("give Sharma ji 340 on credit", ("add_credit", "Sharma ji", None, 340)),
    ("add five hundred and twenty to Ramesh's account", ("add_credit", "Ramesh Kumar", None, 520)),
    ("Ramesh paid 200", ("record_payment", "Ramesh Kumar", None, 200)),
    ("received two thousand five hundred from Gupta", ("record_payment", "Gupta ji", None, 2500)),
    ("Ramesh gave twenty five rupees", ("record_payment", "Ramesh Kumar", None, 25)),
    ("How much does Gupta owe", ("check_balance", "Gupta ji", None, None)),
    ("what is Gupta's balance", ("check_balance", "Gupta ji", None, None)),
    ("sold 2 Maggi", ("record_sale", None, "Maggi", None)),
    ("how much Maggi is left", ("stock_check", None, "Maggi", None)),
    ("how much sugar do we have", ("stock_check", None, "Sugar", None)),
    ("today's summary", ("daily_summary", None, None, None)),
    ("how much did I earn today", ("daily_summary", None, None, None)),
    ("how much did I sell today", ("daily_summary", None, None, None)),
    ("do not add 500 to Ramesh", ("unknown", None, None, None)),
    ("don't add 500 to Ramesh", ("unknown", None, None, None)),
    ("add 500 to Rakesh account on credit", ("add_credit", "Rakesh", None, 500)),
    # Hindi
    ("रमेश के खाते में पांच सौ बीस लिखो", ("add_credit", "Ramesh Kumar", None, 520)),
    ("गुप्ता जी ने दो सौ दिए", ("record_payment", "Gupta ji", None, 200)),
    ("मैगी कितनी बची है", ("stock_check", None, "Maggi", None)),
    # Tamil
    ("ரமேஷ் கணக்கில் 520 கடன் எழுது", ("add_credit", "Ramesh Kumar", None, 520)),
    ("ரமேஷுக்கு ஐநூற்றி இருபது ரூபாய் கடன்", ("add_credit", "Ramesh Kumar", None, 520)),
    ("ஷர்மா ஜிக்கு 340 கடன்", ("add_credit", "Sharma ji", None, 340)),
    ("ரமேஷ் 200 ரூபாய் கொடுத்தார்", ("record_payment", "Ramesh Kumar", None, 200)),
    ("குப்தா ஜி ஐநூறு கட்டினார்", ("record_payment", "Gupta ji", None, 500)),
    ("குப்தா ஜி எவ்வளவு பாக்கி", ("check_balance", "Gupta ji", None, None)),
    ("ரமேஷ் கணக்கு", ("check_balance", "Ramesh Kumar", None, None)),
    ("2 மேகி விற்றேன்", ("record_sale", None, "Maggi", None)),
    ("5 கிலோ அரிசி வித்தேன்", ("record_sale", None, "Rice", None)),
    ("மேகி எவ்வளவு இருக்கு", ("stock_check", None, "Maggi", None)),
    ("சர்க்கரை ஸ்டாக்", ("stock_check", None, "Sugar", None)),
    ("வெங்காயம் எவ்வளவு மீதி", ("stock_check", None, "Onion", None)),
    ("இன்றைய கணக்கு சொல்லு", ("daily_summary", None, None, None)),
    ("இன்னைக்கு எவ்வளவு சம்பாதிச்சேன்", ("daily_summary", None, None, None)),
    ("ரமேஷ் கணக்கில் 500 எழுதாதே", ("unknown", None, None, None)),
])
def test_commands(context, text, expected):
    assert facts(parse_command(text, context)) == expected


@pytest.mark.parametrize("text", [
    "Order 2 cases of Parle-G and 10 kg sugar",
    "two cases Parle G and ten kilo sugar order",
    "पारले जी के दो केस और दस किलो चीनी ऑर्डर करो",
    "பார்லே ஜி 2 கேஸ் மற்றும் 10 கிலோ சர்க்கரை ஆர்டர் பண்ணு",
])
def test_orders(context, text):
    intent = parse_command(text, context)
    assert intent.type == "place_order"
    assert [(line.item, line.qty, line.unit) for line in intent.items] == [("Parle-G", 2, "case"), ("Sugar", 10, "kg")]


@pytest.mark.parametrize("word,kind", [
    ("yes", "confirm"), ("हाँ", "confirm"), ("ஆமா", "confirm"), ("ஆம்", "confirm"), ("சரி", "confirm"),
    ("no", "cancel"), ("नहीं", "cancel"), ("இல்லை", "cancel"), ("வேண்டாம்", "cancel"),
])
def test_yes_and_no(context, word, kind):
    assert parse_command(word, context).type == kind


@pytest.mark.parametrize("tamil_name,customer", [
    ("ரமேஷ்", "Ramesh Kumar"), ("சுனிதா", "Sunita Verma"), ("ஷர்மா", "Sharma ji"), ("குப்தா", "Gupta ji"),
    ("இம்ரான்", "Imran Khan"), ("லட்சுமி", "Lakshmi Devi"), ("விஜய்", "Vijay Yadav"), ("அனிதா", "Anita Joshi"),
])
def test_every_seed_customer_in_tamil(context, tamil_name, customer):
    assert parse_command(f"{tamil_name} கணக்கு", context).customer == customer


@pytest.mark.parametrize("tamil_name", ["ராகேஷ்", "மகேஷ்", "சுரேஷ்"])
def test_similar_tamil_name_is_not_an_existing_khata(context, tamil_name):
    intent = parse_command(f"{tamil_name} 200 ரூபாய் கொடுத்தார்", context)
    assert (intent.type, intent.customer_id) == ("record_payment", None)


def test_unreadable_tamil_number_records_no_amount(context):
    intent = parse_command("ரமேஷுக்கு ஐநூற்றி இருபத்தொன்பது கடன்", context)
    assert (intent.type, intent.customer, intent.amount) == ("add_credit", "Ramesh Kumar", None)


def test_tamil_sound_matching():
    assert skeleton(transliterate("குப்தா")) == skeleton("gupta")
    assert skeleton(transliterate("ரமேஷ்")) == skeleton("ramesh") != skeleton("rakesh")


@pytest.mark.parametrize("lang,greeting,unit", [("en", "Hello", "kg"), ("hi", "नमस्ते", "किलो"), ("ta", "வணக்கம்", "கிலோ")])
def test_whatsapp_order_is_in_the_chosen_language(client, lang, greeting, unit):
    sugar = next(i for i in client.get("/items").json() if i["name"] == "Sugar")
    orders = client.post("/orders", json={"lines": [{"item_id": sugar["id"], "qty": 10}]},
                         headers={"Accept-Language": lang}).json()
    message = unquote(orders[0]["whatsapp_url"])
    assert greeting in message and f"Sugar: 10 {unit}" in message


@pytest.mark.parametrize("header,text", [
    ("en", "Only 6 kg of Sugar"), ("hi", "स्टॉक"), ("ta", "இருப்பு"), ("fr-FR", "Only 6 kg of Sugar"),
])
def test_errors_are_in_the_chosen_language(client, header, text):
    sugar = next(i for i in client.get("/items").json() if i["name"] == "Sugar")
    response = client.post("/sales", json={"item_id": sugar["id"], "qty": 500}, headers={"Accept-Language": header})
    assert response.status_code == 400 and text in response.json()["detail"]


@pytest.mark.parametrize("word", ["கடன்", "ஆமா", "add", "owe"])
def test_command_words_in_any_language_are_reserved(client, word):
    response = client.post("/shop-words", json={"word": word, "target_type": "item", "target_id": 1})
    assert response.status_code == 400
