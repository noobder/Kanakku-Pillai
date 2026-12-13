# Architecture

![System architecture](architecture.png)

## One voice entry, start to finish

![Workflow](workflow.png)

## Parts

| Part | Files | Job |
|---|---|---|
| Speech-to-speech relay | `backend/app/live.py`, `routers/live.py` | Connects the browser to Gemini Live and enforces the safety rules |
| Browser audio | `frontend/src/lib/live.ts`, `public/pcm-worklet.js` | Mic to 16 kHz PCM, plays Gemini's 24 kHz voice |
| Text understanding | `backend/app/parser/` | Gemini for meaning; rule parser without a key; name and unit matching |
| Commands to actions | `frontend/src/lib/commands.ts` | Builds the confirm card and runs the save. Used by voice and text alike |
| REST API | `backend/app/routers/` | The only way anything is written |
| Ledger | `backend/app/models.py`, `ledger.py` | SQLite; triggers stop edits and deletes |
| Export | `backend/app/routers/export.py` | Excel files |
| Customer ordering (QR) | `backend/app/routers/portal.py`, `frontend/src/portal/`, `frontend/src/pages/OnlinePage.tsx` | Customers sign in with a code, order by voice; the shop accepts, packs and hands over |
| Payment reminders | `backend/app/routers/reminders.py` | Who is over the shop's credit limits; sends WhatsApp reminders, by hand or daily |

## Safety rules

| Risk | What stops it |
|---|---|
| Gemini saves something by itself | It has no save function. It can only propose; `confirm_action` is refused unless the owner's transcribed words contain a yes and no "no" or "wait" |
| Gemini hears its own voice and "says yes" | The browser sends no microphone audio while Gemini is speaking |
| An old "yes" confirms a new card | Words heard before the card appeared do not count; one yes saves once |
| Money goes to the wrong person | Names are matched by strict rules, not by the model ("Rakesh" is not "Ramesh") |
| Impossible entries | Amount limits, unit checks, stock cannot go below zero |
| History is rewritten | Database triggers refuse updates and deletes |
| Another website uses the app or your key | Origin checks on the REST API and the WebSocket; ports bound to this computer |
| A customer's order is changed by someone else | Customers sign in with a one-time code to their number and see only their own orders; prices and stock come from the shop's list, never from the assistant |
| A customer is reminded every day | A reminder is not sent again for the "do not remind again" days; each one is logged |
| The key leaks | Sent in a header or the first WebSocket message, never in an address; not logged or stored on the server |

## Limits

- Sign-in with roles (master, admin, worker). Customers on the QR page sign in with a code sent to their number; without
  an SMS service the code is shown on screen (demo mode).
- Phones need the app on an HTTPS address (a tunnel or a real host) to use the QR page and its microphone.
- Gemini can mishear. The confirm card is the owner's check; read it before saying yes.
- Because the mic is ignored while Gemini talks, you cannot interrupt it mid-sentence.
- Live conversation and the simple mic need internet. Typed commands with the offline rules do not.
