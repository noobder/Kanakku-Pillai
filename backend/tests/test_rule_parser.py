import pytest

from app.parser import parse_command
from app.parser.numbers import replace_number_words


def parse(text, context):
    return parse_command(text, context)


@pytest.mark.parametrize("text,customer,amount", [
    ("Ramesh ka 520 udhaar likho", "Ramesh Kumar", 520),
    ("Sharma ji 340 khate mein", "Sharma ji", 340),
    ("Ramesh 520 udhaar", "Ramesh Kumar", 520),
    ("520 udhaar likh do Ramesh ka", "Ramesh Kumar", 520),
    ("Ramesh ko 200 diye", "Ramesh Kumar", 200),
    ("Ramesh ka paanch sau udhaar likho", "Ramesh Kumar", 500),
    ("Gupta ji ke khate mein do hazaar paanch sau", "Gupta ji", 2500),
    ("रमेश का 520 उधार लिखो", "Ramesh Kumar", 520),
    ("शर्मा जी के खाते में ₹340", "Sharma ji", 340),
])
def test_add_credit(context, text, customer, amount):
    intent = parse(text, context)
    assert (intent.type, intent.customer, intent.amount) == ("add_credit", customer, amount)
    assert intent.customer_id is not None
    assert intent.parser == "rules"


@pytest.mark.parametrize("text,customer,amount", [
    ("Ramesh ne 200 diye", "Ramesh Kumar", 200),
    ("Gupta ji ne 500 jama kiye", "Gupta ji", 500),
    ("200 rupaye diye Ramesh ne", "Ramesh Kumar", 200),
    ("Gupta ji ne paanch sau jama kiye", "Gupta ji", 500),
    ("गुप्ता जी ने पांच सौ जमा किए", "Gupta ji", 500),
    ("Ramesh ne udhaar ke 100 diye", "Ramesh Kumar", 100),
])
def test_record_payment(context, text, customer, amount):
    intent = parse(text, context)
    assert (intent.type, intent.customer, intent.amount) == ("record_payment", customer, amount)


@pytest.mark.parametrize("text,customer", [
    ("Gupta ji ka kitna baaki hai", "Gupta ji"),
    ("Ramesh ka hisaab", "Ramesh Kumar"),
    ("kitna baaki hai Sharma ji ka", "Sharma ji"),
    ("सुनीता वर्मा का कितना बाकी है", "Sunita Verma"),
])
def test_check_balance(context, text, customer):
    intent = parse(text, context)
    assert (intent.type, intent.customer) == ("check_balance", customer)


@pytest.mark.parametrize("name", ["sharma", "sharma ji", "Sharmaji", "SHARMA JI", "sharmajee"])
def test_fuzzy_customer_names(context, name):
    intent = parse(f"{name} ka hisaab", context)
    assert intent.customer == "Sharma ji"


@pytest.mark.parametrize("text,item,qty,unit", [
    ("do Maggi becha", "Maggi", 2, None),
    ("5 kilo chawal becha", "Rice", 5, "kg"),
    ("3 Parle-G sold", "Parle-G", 3, None),
    ("teen maggie bech di", "Maggi", 3, None),
    ("500 gram cheeni becha", "Sugar", 0.5, "kg"),
    ("दो मैगी बेचा", "Maggi", 2, None),
    ("Maggi bech do", "Maggi", 1, None),
])
def test_record_sale(context, text, item, qty, unit):
    intent = parse(text, context)
    assert (intent.type, intent.item, intent.qty, intent.unit) == ("record_sale", item, qty, unit)


@pytest.mark.parametrize("text,item", [
    ("Maggi kitna bacha hai", "Maggi"),
    ("cheeni ka stock", "Sugar"),
    ("chawal kitna hai", "Rice"),
    ("aata ka stock", "Aashirvaad Atta"),
    ("doodh kitna bacha", "Amul Milk"),
    ("namak ka stock", "Tata Salt"),
    ("pyaaz kitna bacha hai", "Onion"),
    ("chai patti ka stock", "Tea"),
    ("चीनी कितनी बची है", "Sugar"),
])
def test_stock_check_and_aliases(context, text, item):
    intent = parse(text, context)
    assert (intent.type, intent.item) == ("stock_check", item)


@pytest.mark.parametrize("text", [
    "Parle-G ke 2 case aur 10 kilo cheeni order karo",
    "do case Parle G aur das kilo chini order karo",
    "पारले जी के 2 केस और 10 किलो चीनी ऑर्डर करो",
])
def test_place_order(context, text):
    intent = parse(text, context)
    assert intent.type == "place_order"
    assert [(l.item, l.qty, l.unit) for l in intent.items] == [("Parle-G", 2, "case"), ("Sugar", 10, "kg")]
    assert all(l.item_id for l in intent.items)


@pytest.mark.parametrize("text", [
    "aaj ka hisaab batao", "aaj kitna kamaya", "आज का हिसाब बताओ", "aaj ki bikri",
])
def test_daily_summary(context, text):
    assert parse(text, context).type == "daily_summary"


def test_shop_word_customer_nickname(context):
    intent = parse("Pinku ki mummy ka 150 udhaar likho", context)
    assert (intent.type, intent.customer, intent.amount) == ("add_credit", "Sunita Verma", 150)
    intent = parse("पिंकू की मम्मी का कितना बाकी है", context)
    assert (intent.type, intent.customer) == ("check_balance", "Sunita Verma")


def test_shop_word_item(context):
    assert parse("kanda ka stock", context).item == "Onion"


def test_new_customer_keeps_spoken_name(context):
    intent = parse("Mohan ka 100 udhaar likho", context)
    assert (intent.type, intent.customer, intent.customer_id) == ("add_credit", "Mohan", None)


@pytest.mark.parametrize("text,kind", [
    ("haan", "confirm"), ("ha", "confirm"), ("yes", "confirm"), ("हाँ", "confirm"),
    ("nahi", "cancel"), ("no", "cancel"), ("नहीं", "cancel"),
])
def test_confirm_cancel(context, text, kind):
    assert parse(text, context).type == kind


@pytest.mark.parametrize("text", ["", "kal mausam kaisa rahega", "hello"])
def test_unknown(context, text):
    assert parse(text, context).type == "unknown"


@pytest.mark.parametrize("words,expected", [
    ("ek", "1"), ("do", "2"), ("teen", "3"), ("char", "4"), ("paanch", "5"), ("chhe", "6"), ("saat", "7"),
    ("aath", "8"), ("nau", "9"), ("das", "10"), ("bees", "20"), ("pachaas", "50"), ("sau", "100"),
    ("hazaar", "1000"), ("paanch sau", "500"), ("ek sau bees", "120"), ("do hazaar paanch sau", "2500"),
    ("likh do", "likh do"), ("do teen", "2 3"),
])
def test_number_words(words, expected):
    assert " ".join(replace_number_words(words.split())) == expected
