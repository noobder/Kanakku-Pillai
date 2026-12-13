# Finals runbook

## The day before

1. Create a Gemini key at <https://aistudio.google.com/apikey> on a **billed** project if you can. Free-tier limits can
   run out during rehearsals.
2. Run the full pre-flight (below) until it says **READY**.
3. Rehearse the script three times aloud, on the laptop and network you will use.
4. Copy `video/kanakku-pillai-demo.mp4` and the pitch PDF to the laptop desktop and a phone.
5. Note that the video shows the earlier version, without live conversation.

## 30 minutes before

```powershell
# 1. Open Docker Desktop and wait until it says "running". Then, in the project folder:
$env:ALLOW_DEMO_RESET = "1"; docker compose up -d

# 2. Sign in as the master admin, then: gear icon -> Reset demo data     (erases all shop records; accounts stay)

# 3. Switch the reset off again
$env:ALLOW_DEMO_RESET = "0"; docker compose up -d

# 4. Check everything, including a real spoken exchange with Gemini
cd backend
.venv\Scripts\python scripts\preflight.py
```

Then:

- Use **Chrome**. Open <http://localhost:5173>, press Ctrl+F5.
- **Speak** tab -> paste the key -> **Test and save** -> choose **Talk with Gemini**.
- Allow the microphone. Use a headset or a close mic if the hall is loud.
- Plug in the charger, turn off notifications and VPN, keep a phone hotspot ready, set volume to the hall.

For the QR ordering demo on a real phone:

- Start a tunnel: `cloudflared tunnel --url http://localhost:5173` and copy the `https://…trycloudflare.com` address.
- **Online** tab -> *Address in the QR code* -> paste it -> **Save address**. Scan the QR with the phone once to check
  it opens, allow the microphone on the phone.
- No SMS service: the sign-in code shows on the phone's screen. Say so if asked.
- No tunnel or no internet: open `http://localhost:5173/order` in a second, phone-sized browser window instead.

Sign in **before** you go on stage; the sign-in is remembered for 30 days. `preflight.py` asks for your username and
password.

## The demo (about 3 minutes)

Wait until the screen says **Listening** before you speak. While Gemini talks, the mic is off.

| # | Say | Then | Point out |
|---|---|---|---|
| 1 | "Add five hundred rupees credit to Ramesh" | wait, say **"yes"** | The card appears before anything is saved |
| 2 | "How much does Gupta owe?" | | Answered from the real ledger |
| 3 | "Gupta paid two hundred" | **"yes"** | Balance drops on the Credit tab |
| 4 | "Add one thousand credit to Sharma" | say **"no"** | Nothing is saved: the owner is in control |
| 5 | "What is running low?" | | Stock figures |
| 6 | "Order two cases of Parle-G" | **"yes"**, show the WhatsApp button | Distributor chosen automatically |
| 7 | Switch to **தமிழ்**, start again: "குப்தா ஜி எவ்வளவு பாக்கி" | | Same shop, another language |
| 8 | Credit tab -> **Download all customers (Excel)** | | Records are protected and portable |
| 9 | Phone: scan the QR, sign in with the code, say "2 Maggi and 1 kilo sugar", **Place order** | | The customer orders by voice, from their phone |
| 10 | Laptop: **Online** tab -> **Accept** -> **Packed, ready** -> **UPI** | show the phone: *Handed over* | The order is tracked end to end; stock goes down |
| 11 | Credit tab -> **Payment reminders** -> **Send reminders** | | Who crossed the shop's limits gets one WhatsApp reminder |

Rehearse these exact lines. Drop any line that does not work reliably for your voice.

## If something goes wrong (do not apologise, just step down)

| What you see | Do this |
|---|---|
| Gemini misheard | Say **"no"** or tap Cancel, then repeat slowly |
| It will not take your "yes" | Tap **Confirm** |
| "Switched to the simple mic" | Carry on with the simple mic |
| No internet | Phone hotspot. Still none: **type** the command (works offline) |
| App not loading | `docker compose up -d`, wait 20 seconds, Ctrl+F5 |
| Laptop or hall fails | Play the video |

## Likely questions

| Question | Honest answer |
|---|---|
| Can the AI save wrong money? | It can only propose. The owner confirms, names are matched by strict rules, and a save needs a heard "yes" |
| Is the UPI payment real? | No, it is a simulation of an incoming alert |
| What about privacy? | In live mode the voice goes to Google; questions send balances and stock. Typed commands work with no AI at all |
| What if the owner makes a mistake? | Records cannot be edited; an opposite entry is added |
| Is there a login? | Yes: master, admin and worker roles; customers on the QR page sign in with a one-time code |
| Can a customer's assistant give a discount or a wrong price? | No. Prices and stock come from the shop's list; the shop accepts every order before it counts |
| When are customers reminded to pay? | When they owe more than the shop's limit (default ₹2,000) or have not paid for 30 days, at most once a week |
| Has a shop owner used it? | Say what is true. If none has, say that testing with owners is the next step |
| How accurate is it? | Quote only what you measured, for example with `scripts\check_gemini.py` |
