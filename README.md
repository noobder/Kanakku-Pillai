# Kanakku Pillai

<img src="frontend/public/logo.svg" alt="Kanakku Pillai logo" width="96">

**Your shop's accountant, who listens.** A *Kanakku Pillai* is the person who keeps a business's accounts. This app
does that job for a small kirana shop: the owner speaks (English, Hindi or Tamil) and it records credit, payments and
sales, tracks stock, prepares distributor orders and sums up the day.

**To get proper responses to free speech, add your Gemini API key** (see below). Without it only common phrasings
are understood.

- `frontend/`: Vite, React, TypeScript, Tailwind CSS, Web Speech API, Recharts
- [docs/](docs/ARCHITECTURE.md): architecture, workflow and finals runbook
- `backend/`: FastAPI, SQLModel/SQLite, Google Gemini for understanding, with an offline rule-based fallback

## Run with Docker (quickest)

The same commands work on **Windows** and **Linux**. Run them in the project folder.

| | Windows | Linux |
|---|---|---|
| Install | [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/), then **open it** | [Docker Engine](https://docs.docker.com/engine/install/) with the Compose plugin |
| Compose version | 2.24 or newer (`docker compose version`) | 2.24 or newer |
| Permission | none extra | use `sudo`, or add yourself to the `docker` group |

```bash
docker compose up -d --build     # build and start
docker compose logs -f           # watch logs
docker compose down              # stop (data is kept)
docker compose down -v           # stop and DELETE the database
```

App: <http://localhost:5173>, API docs: <http://localhost:8000/docs>. Open the app in Chrome or Edge (Chrome on
Linux; Firefox has no speech recognition) and allow the microphone. Spoken replies on Linux depend on the voices the
browser offers.

To enable the demo reset for one start:

```bash
ALLOW_DEMO_RESET=1 docker compose up -d                  # Linux
```
```powershell
$env:ALLOW_DEMO_RESET = "1"; docker compose up -d        # Windows
```

On a Linux **server**, the ports are open to that machine only, and browsers allow the microphone only on `localhost`
or HTTPS. To use it from your own computer, tunnel both ports:
`ssh -L 5173:localhost:5173 -L 8000:localhost:8000 user@server`.

- The Gemini key is pasted into the app (see below). If you use `backend/.env` instead, run `docker compose up -d`
  after editing it; `docker compose restart` does **not** reread it.
- After changing code, run `docker compose up -d --build`.
- The database lives in the `kanakku-pillai_dukaan-data` volume. The container clock is `Asia/Kolkata`; override it with `TZ`.
- Both ports are bound to this computer only.
- Docker and the manual setup use the same ports, so run one at a time.

## Setup without Docker (Windows, PowerShell)

You need Python 3.11+ and Node.js 20.19+ (or 22.12+).

**Backend**

```powershell
cd backend
py -3.11 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
```

**Frontend**

```powershell
cd frontend
npm install
```

## Understanding: add your Gemini key

Without a key the app uses offline rules, which handle the expected phrasings. With a Gemini key, the **meaning** of
what you say decides the action, so free speech such as "Ramesh took some things, put it on his tab" works.

1. Create a key at <https://aistudio.google.com/apikey>.
2. In the app, on the first tab, open **Add Gemini key for smart understanding** (the violet box), paste it and press
   **Test and save**. Nothing is saved if Google rejects it.

The key is kept in that browser and sent to your backend with each command; the backend does not store or log it.
To set one key for every browser instead, put `GEMINI_API_KEY=...` in `backend/.env`. `GEMINI_MODEL` defaults to
`gemini-3.5-flash-lite`.

- Each reply card shows **AI (Gemini)** or **Rules (offline)**.
- With Gemini you can also **ask questions** ("who owes the most?", "what is running low?"), add a customer by voice,
  and follow up ("200" after being asked how much). If something is unclear, the AI asks for what is missing.
  AI answers can be wrong; the Credit, Stock and Accounts tabs hold the exact figures.
- If Gemini fails (bad key, quota, no network, more than 8 seconds), the rules handle that command and a yellow
  message says why.
- Gemini decides what you mean. Which khata is charged is still matched by name rules, so "Rakesh" never lands on
  "Ramesh". Nothing is saved until you confirm.
- **Privacy:** your commands, customer names and item names go to Google. When you ask a question, balances,
  recent entries, stock, prices and today's totals go too (never phone numbers).
  On the free tier Google may use this to improve its products and people may review it; use a paid (billed)
  project for real customer data.

**Check how well it understands** (real calls on your key):

```powershell
cd backend
$env:GEMINI_API_KEY = "your-key"
.venv\Scripts\python scripts\check_gemini.py
```

## Talk with Gemini (speech-to-speech)

With a Gemini key, the **Speak** tab offers **Talk with Gemini**: tap once, speak, and Gemini (`gemini-3.8-live`)
answers aloud. Say "yes" or "no" to its confirm question, or tap the buttons. It switches to the **Simple mic**
automatically if Gemini cannot be reached, and typing always works. Wait for **Listening** before speaking: the mic
is ignored while Gemini talks.

Check the whole chain before a demo (real call on your key, saves nothing):

```powershell
cd backend
.venv\Scripts\python scripts\preflight.py
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it works and why it cannot save on its own, and
[docs/FINALS.md](docs/FINALS.md) for the demo runbook.

### Hands-free: say "Kanakku"

Turn on **Hands-free** next to the assistant and say "Kanakku" (or "Kanakku, show monthly sales" in one go). No
teaching is needed: each short burst of speech is written down by a small speech recogniser (Whisper tiny, about
75 MB) that runs inside this backend, offline, and is checked for the word. The audio is never stored, and long
conversations are never sent. Set `WAKE_WORD=off` to turn it off; the browser's own recogniser is used instead.

## Voice

Speech-to-text and spoken replies use the **browser's own voices**; no paid voice service.

- Use Chrome or Edge and allow the microphone. Recognition needs internet.
- A spoken reply needs a voice for that language. Edge includes online Tamil and Hindi voices; Chrome includes a
  Hindi voice but usually no Tamil one. You can also add voices in Windows *Settings → Time & language → Speech*.
- Without a Tamil voice, Tamil is read in English letters by an Indian English voice, and the app says so once.

## Run (two terminals)

```powershell
# Terminal 1
cd backend
.venv\Scripts\python -m uvicorn app.main:app --port 8000

# Terminal 2
cd frontend
npm run dev
```

- App: <http://localhost:5173>
- API docs: <http://localhost:8000/docs>

Open the app in **Chrome or Edge** (best Web Speech API support) and **allow microphone access**.
Voice recognition in these browsers needs internet; without it, type the same commands in the box under the mic.

To point the frontend at another backend, set `VITE_API_URL` in `frontend/.env`. The backend only accepts
browser requests from `localhost:5173` / `127.0.0.1:5173`; edit `app/main.py` to add other origins. To demo on a
real phone you would also need HTTPS, because browsers block the mic on plain-HTTP network addresses.
Chrome's device toolbar (390 px) is the simple way to show the phone layout.

## Accounts: the master admin

- **The first account created becomes the master admin.** Create it yourself before anyone else opens the app.
- Anyone who registers later waits until the master presses **Approve** (home screen or Settings). The master can also
  block someone, which signs them out at once.
- Only the master sees **People with access** and **What is happening** (who did what, including sign-ins, price and
  stock changes, sales and downloads). The activity log cannot be edited.
- Forgot a password? On this computer: `docker compose exec backend python -m app.reset_password USERNAME`

## Products

- **Upload your list:** Products → *Upload list* → *Get the template*. Fill it, choose the file, check the preview,
  then save. Only **Name** and **Price** are required; empty cells keep the current value of an existing product.
- Add, edit or remove one product by hand, or by voice: "set price of Maggi to 15", "add 50 Maggi to stock",
  "new product Jeera price 40". Every change is shown for confirmation first.
- **Stock warnings:** set *Warn me below* for a product. When a sale takes it there, or it sells out, the app says so
  at once, shows a red count on the Products tab, lists it on the home screen and offers a one-tap order.

## Restocking and salespeople

1. **Orders → Salespeople:** add each one with phone and UPI ID. Choose the supplier when editing a product.
2. When stock runs low, a **draft order** appears (or press *Check low stock*).
3. Get today's rates: *Ask on WhatsApp*, *Call myself*, or a **practice call**. Type or correct the rates and
   **Approve**. Any later edit needs approval again.
4. Confirm with the salesperson, choose **Pay by UPI** or **Pay later**, then *Salesperson confirmed*.
5. Pay by scanning the QR code, press *I have paid*. Press *Goods received* to add the stock.
6. **Each salesperson's account** (*Account* on their card): goods bought, payments made, what the shop owes them
   and the products bought from them with the last rate. Received orders are owed until paid. By voice: "Raju se 10
   kilo cheeni 400 mein liya, baad mein dena hai" (stock goes up, ₹400 owed) or "paid Raju 500". Like the customer
   ledger, these entries are never changed; what is owed is worked out from them.

**The practice call is not a phone call.** With a Gemini key, Gemini speaks as the shop's assistant (it says it is an
AI) and a person at the laptop plays the salesperson. It can only fill in what it heard; it cannot approve, order or
pay. Real automatic phone calls would need a calling service, an Indian number and a hosted server.

## A real shop

- A new installation starts **empty**; the first sign-up can choose sample data instead.
- To wipe a demo and start your real shop: `docker compose down -v` (deletes everything), then `docker compose up -d`.
- The database is backed up every day inside the data volume (last 14 days). Copy the backups out regularly:
  `docker compose cp backend:/data/backups ./backups`

## Your data: protected, and downloadable in Excel

- **Add a customer:** Credit tab → *Add customer* (name, and optionally a phone number for WhatsApp reminders; a
  10-digit number gets +91). Check the spelling, because a saved customer cannot be changed or removed. Names must be
  unique. If two customers share a first name, say the full name.

- **Download:** the home page, the Credit tab and Settings (gear icon) offer *Download all customers (Excel)*; open a
  customer for *Download this customer (Excel)*. Each file has a customer sheet with balances and an entry sheet.
  The same files are at `/export/customers.xlsx` and `/export/customers/{id}.xlsx`.
- **No editing or deleting:** database triggers refuse any change to saved customers, credit entries, payments,
  sales and orders (an order can still be marked Delivered). New entries can be added. Stock counts
  remain changeable, because they are not records.
- **Correcting a mistake:** there is no undo. Add an opposite entry; note that a "payment" used as a correction also
  counts as money collected that day.
- **Demo reset is off.** It erases every record. To enable it for a demo:
  ```powershell
  $env:ALLOW_DEMO_RESET = "1"; docker compose up -d      # then Settings -> Reset demo data
  $env:ALLOW_DEMO_RESET = "0"; docker compose up -d      # switch it off again
  ```
- **Limits:** there is no login, so anyone who can open the app can add entries and download the data. Someone with
  access to this computer's files could still tamper with the database. The protection on the Excel sheets only
  prevents accidental edits of that copy.

## Languages

The app opens in **English**. Pick **हिन्दी** or **தமிழ்** in the header at any time. The choice changes the screen text, the microphone language,
spoken replies, WhatsApp messages and error messages, and is remembered.

| | Example credit | Yes / no |
|---|---|---|
| Hindi / Hinglish | "रमेश का 520 उधार लिखो", "Ramesh ka 520 udhaar likho" | हाँ / नहीं |
| English | "Add 520 credit to Ramesh" | yes / no |
| Tamil | "ரமேஷ் கணக்கில் 520 கடன் எழுது" | ஆமா / இல்லை |

- Replies come in the **selected** language, whatever language you spoke.
- In browser mode, a natural Tamil voice needs one installed on the device. Try Edge, or add Tamil under Windows
  *Settings → Time & language → Speech*.
- Shop data (names of customers, items, distributors, notes) stays as entered; it is not translated.
- The offline parser covers everyday phrasings, not free speech. Compound Tamil numbers such as
  "இருபத்தொன்பது" are not understood, so the app asks for the amount again; digits always work.
- A new customer spoken in Tamil is saved with an approximate Latin spelling. Check it on the confirm card.
- Text lives in `frontend/src/lib/i18n.ts` (screen) and `backend/app/i18n.py` (server messages).

## Tests

```powershell
cd backend
.venv\Scripts\python -m pytest          # parser, languages, API, regressions (Gemini is mocked)

cd ..rontend
npm test                                  # unit tests
npm run build                             # type-check + production build
npm run test:e2e                          # browser tests in Google Chrome
```

`npm run test:e2e` needs a **throw-away** copy of the app, because it changes and resets data:
`docker compose stop`, then `$env:SEED_DEMO="1"; $env:ALLOW_DEMO_RESET="1"; docker compose -p kp-test up -d --build`.
Afterwards: `docker compose -p kp-test down -v` and `docker compose up -d`.
It uses a fake microphone and speaker, so real recognition and voices still need a manual check.

## 2-minute demo script

Before you start: enable the demo reset (see *Your data* above), open **Settings** (gear icon) → **Reset demo data**,
paste your Gemini key on the **Speak** tab, and turn the volume up.

| Time | Do / say | What the judges see |
|---|---|---|
| 0:00 | "Kirana owners keep udhaar in a notebook. Kanakku Pillai needs only their voice." | Home screen with today's numbers |
| 0:15 | **1. Add udhaar.** Tap the mic: *"Ramesh ka 520 udhaar likho"*. After the card is read out, say *"haan"*. | Confirm card, parser badge, balance becomes ₹1,770 |
| 0:40 | **2. UPI payment.** Tap **Simulate UPI payment**. | Speaker-box voice, green toast, stats update (random customer each time) |
| 0:55 | **3. Stock question.** *"Maggi kitna bacha hai"* | Spoken answer: 96 packets, about 6.4 days |
| 1:10 | **4. WhatsApp order.** *"Parle-G ke 2 case aur 10 kilo cheeni order karo"*, then *"haan"*. Tap the green **WhatsApp** button. | Agarwal Traders picked automatically, message prefilled |
| 1:35 | **5. Daily summary.** *"Aaj ka hisaab batao"*, then open **Accounts** | Spoken cash / UPI / udhaar split and the 7-day chart |
| 1:50 | **Free speech** (needs a Gemini key): type or say *"Ramesh took some things, put it on his tab, two hundred"*, then try it after removing the key. | **AI (Gemini)** understands it; the offline rules do not |

Tips:
- After a spoken "haan", the browser may block the automatic WhatsApp tab. The green button always works.
- The distributor numbers are dummies, so WhatsApp will not find a real chat. Change them in
  `backend/app/seed.py` to your own number to show a real message.
- If the room is noisy, type the command or tap an example.

## How it behaves

- Nothing is saved until you confirm. Balance, stock and summary questions are answered straight away.
- A paid bill waits until the money is in: the assistant asks, and the owner's spoken "yes" (or a tap on Confirm)
  saves it. There is no second tap after a yes.
- Workers can send customers their statement and reminders on WhatsApp, and handle online orders; discounts and
  shop totals stay with the owner and admins.
- Udhaar given also counts as that day's **credit** sale, so `cash + UPI + udhaar = total sales`.
  Payments received are shown separately as *vasooli*.
- Voice sales default to cash; switch to UPI on the confirm card.
- Udhaar for an unknown name offers to open a new khata.
- An order with items from different distributors becomes one order per distributor.
- Marking an order *Delivered* changes only its status; it does not add stock.
- "Kam stock" means less than 3 days of stock; the suggested reorder tops it up to 7 days.
- Hindi and Tamil speech arrive in their own scripts; the rule parser converts them before matching.
- Money is only matched to an existing khata when the name clearly matches; a similar name ("Rakesh" for
  "Ramesh") is treated as a new person.
- A command with "mat" / "don't" records nothing.
- Stock cannot go below zero, and a unit the item is not sold in (kg of Maggi) is refused.

The API refuses changes from other websites, but keep it on this computer: this is a local prototype, so do not expose the backend to the internet.

## WhatsApp messages to customers

Reminders and discount messages are written by the app from fixed templates (in English, Hindi or Tamil) and end
with the owner's number from Settings → Shop and owner.

- **Without setup**: WhatsApp opens with the message ready; tap Send.
- **Sent by themselves**: create a WhatsApp Business account in Meta's developer console, then put `WHATSAPP_TOKEN`
  and `WHATSAPP_PHONE_ID` in `backend/.env` and run `docker compose up -d`. WhatsApp only lets a business send free
  text to someone who wrote to it in the last 24 hours; for everyone else, get a message template approved (body
  with `{{1}}` = name and `{{2}}` = amount) and set `WHATSAPP_TEMPLATE`.
- **Bills**: after a sale to a known customer (on credit, or paid by someone the assistant knows), the bill with
  each product, price, total and balance goes to them on WhatsApp (Settings → *Send customers their bill on
  WhatsApp*). Sent by itself with the Cloud API above; for customers outside the 24 hours, set
  `WHATSAPP_BILL_TEMPLATE` (`{{1}}` name, `{{2}}` total, `{{3}}` products, `{{4}}` balance).

## Customers order from their phone (QR code)

The **Online** tab (owner, admins and workers) shows the shop's QR code. A customer scans it, signs in with their
mobile number and a one-time code, and orders by talking (or typing) to the shop's assistant, in English, Hindi or
Tamil: it knows every product, price and what is in stock, fills the cart, removes things, and says the total. They
can also tap + on a product. They choose pickup or delivery and place the order; nothing is charged online.

The order appears on the Online tab (with a red count on the tab). The shop taps **Accept** (stock is checked),
**Packed, ready**, then **Hand over** with how it was paid: cash, UPI or on the customer's account. Handing over
records the sale exactly like a bill at the counter (stock goes down; *on account* adds it to the customer's credit,
opening an account with the code-checked number if they have none). The customer follows each step under **My
orders**, and can cancel while the order is still new. The assistant also knows the open online orders
("any online orders?").

**Making it work on real phones.** Phones cannot open `localhost`, and the microphone in a phone browser needs
HTTPS. For a demo, run a tunnel to the frontend, for example
`cloudflared tunnel --url http://localhost:5173`, and put the `https://…` address it prints into
**Online → Address in the QR code** (master only). Add the same address to `APP_ORIGINS` in `backend/.env` if
staff will also use the app through it, then `docker compose up -d`. The frontend forwards `/api` to the backend,
so only port 5173 needs to be reachable. Without an SMS service the sign-in code is shown on the customer's screen
(demo mode, see below).

## Payment reminders

**Credit → Payment reminders** lists everyone due a reminder: they owe at least the amount you set (default
₹2,000), *or* have not paid for the number of days you set (default 30), and were not reminded in the last few days
(default 7, so nobody gets the same message every day). The same two limits drive the dashboard's "needs your
attention" alerts. **Send reminders** sends one WhatsApp message to each (the amount, the shop's name and the
owner's number). With the WhatsApp Business API set up (see below), switch on *Send by itself every day* and due
reminders go out without anyone tapping, checked every 6 hours; otherwise each message opens in WhatsApp, ready to
send. Only the master changes the limits; admins can send. Every reminder is written to the activity log.

## Checking customers' mobile numbers (one-time code)

A new customer, a first number for an old customer, and any change to a customer's name or number need a 6 digit
code sent to that number, typed (or said to the assistant) when the customer reads it out. Set an SMS service in
`backend/.env` (`TWILIO_*` or `FAST2SMS_API_KEY`, or `WHATSAPP_OTP_TEMPLATE`). Without one, the app runs in **demo
mode** and shows the code on the shop's screen, which proves nothing about the number. A changed customer keeps their
old name and number on file (`customer_edits`, append-only). `CUSTOMER_OTP=0` turns the check off.

## The board's data analyst

Ask the board (type, or by voice) for any figures: "Maggi sold each week since October", "which customers pay
slowest", "UPI against cash by hour today", "what we owe each salesperson". The analyst agent (LangGraph + Gemini)
writes one read-only SQL query, runs it, corrects itself if the query fails, picks a chart (bar, line, area, pie,
stacked, one number or a table) and says the answer. The database itself refuses anything but reading the shop's
tables: no writing, no other tables, no phone numbers or passwords. "How this was worked out" shows the query.
Without a Gemini key, the board shows the ready views for common requests.
