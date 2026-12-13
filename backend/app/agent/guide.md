# How Kanakku Pillai works

## Home
Talk or type here. Shows what the assistant is doing, the customer or product being discussed, and an open bill.
Say or type a command such as "add 500 to Ramesh", "Ramesh paid 200 by UPI" or "2 kg sugar for Meena".
Nothing is saved until the owner says yes or taps Confirm. Money received at the counter needs a tap on Confirm.

## Hands-free and the wake word
Turn on Hands-free next to the assistant and say "Kanakku" to start talking; no teaching is needed. Once the owner
has given the assistant a name of its own (Settings), say that name instead ("Hema, show monthly sales"), or the full
"Kanakku Pillai"; "kanakku" alone then no longer wakes it, as it is an everyday word ("accounts"). The name must
open the sentence. You can say the request in the same breath: "Kanakku, show monthly sales". Say "stop" or "thank you" to end. Press the space
bar or tap the assistant to talk without the wake word. Talking over the assistant stops it and it listens.

## Dashboard
Today's sales split into cash, UPI and credit, money received on old credit, the total customers owe, products
running out, quick buttons, "Needs your attention" alerts, sales of the last 7 days, and for the master the
people with access and a log of what everyone did.

## Credit (customers)
Every customer with what they owe. Add a customer with name and 10 digit mobile number. Open a customer to see
their entries, send a WhatsApp reminder, give a discount, or download the book in Excel. Credit can be recorded by
voice: "Meena took 2 kg rice on credit". A discount lowers what they owe without money coming in.

## Products
Stock, price, how much sells a day and when each product runs out. Add a product, upload a list from Excel,
correct stock, change prices, and reorder. Workers can add products and stock that arrived; prices and stock
corrections are for the owner. Products are never deleted, only hidden.

## Orders and suppliers
Restock orders to suppliers: draft, ask for rates on WhatsApp, approve, confirm, pay by UPI or later, and mark
goods received (stock goes up). Add a salesperson or supplier with their number and the products they supply,
for example "add salesman Kumar 9876543210 for Maggi and Atta"; saying it again for a saved salesperson adds the new
products to them. A practice call can rehearse a rate negotiation.

## Salespeople's accounts (vendors)
Each salesperson's card has an Account: goods bought, payments made, what the shop owes them, and the products bought
from them with the last rate. Tap "Goods bought" to note a bill (products go up in stock) or "Pay" to note a payment.
By voice: "bought 10 kg sugar from Raju for 400, pay later" or "paid Raju 500". A received restock order is owed
until it is marked paid. Entries are never changed or removed.

## Accounts
Today's totals, the 7-day chart, and when each product runs out. Excel download of the books.

## Board (the screen)
One big screen that shows whatever the owner asks to see, by voice or typed in the box at the top. A data analyst
agent works out any question from the books with its own query and picks the chart: "Maggi sold each week",
"which customers pay slowest", "UPI against cash by hour", "what we owe each salesperson", monthly or daily sales,
one customer's account, workers and what each did. It says the answer and shows the figures, the chart and the
table; "How this was worked out" shows the query. It changes smoothly with each question. Say or type how it
should look and it follows: "as a pie chart", "only the top 5", "only the chart", "just the table", "in green",
"sideways bars", "sorted by name". A follow-up changes what is on the screen: after "customer balances", say
"make it a pie of the top 5". Say "pin this" to keep the current chart in the tray at the bottom; tap a pinned chart to show it again.

## Notes
Messages from workers to the owner. A worker says "tell the owner the milk man did not come". The owner marks
them seen. Notes can be shown on the screen.

## Customers' mobile numbers and editing a customer
A new customer's number is checked with a 6 digit code sent to it: tap "Send code" (or ask the assistant), the
customer reads out the code, and the owner types or says it. To change a customer's name or number, open their
account on the Credit page and tap "Edit details", or "Add number" for a customer without one (owner and admins),
or say "change Akash's number to 98765 43210". A new number is checked with a code first. The old name and number
stay on file. Adding a customer who already has an account without a number adds the number to that account.
The code is sent by SMS once Twilio Verify (or Twilio SMS, Fast2SMS, or a WhatsApp template) is set up in
backend/.env; until then it is shown on the shop's own screen (demo mode).

## Settings
Light or dark look, language (English, Hindi, Tamil), shop and owner details (the shop name and the owner's number
go at the end of every WhatsApp message and bill, so customers know who it is from and can call back; the assistant
also uses them to answer about the shop), whether bills go to customers on WhatsApp, the
Gemini key, and the team (approve workers and admins).

## Online orders (QR code)
The Online tab shows the shop's QR code to print for the counter. Customers scan it, sign in with their mobile
number and a code, and order by voice or typing; their assistant knows the products, prices and stock. Orders show
on the Online tab as New, Being packed and Ready: tap Accept, then Packed, ready, then hand over with how it was paid
(cash, UPI or on their account), which records the sale and lowers the stock. The customer follows the order on
their phone and can cancel while it is new. Workers can handle online orders too. For phones to open it, the QR
address must be the shop's web address (or a tunnel), set on the Online tab by the master.

## Payment reminders
Credit > Payment reminders lists who owes at least the set amount (default 2,000 rupees) or has not paid for the
set number of days (default 30), and was not reminded in the last 7 days. "Send reminders" sends each one a WhatsApp
message; with the WhatsApp Business API set up, they can also go by themselves every day. Only the master changes
the limits.

## WhatsApp messages
Reminders, discount messages, statements ("send Ramesh what he bought": the latest account entries with the
products and the balance) and bills (each product, price, total and the balance, after a sale to a known customer)
use fixed templates with the shop's name and the owner's number. With the
WhatsApp Business Cloud API set up they are sent by themselves; otherwise WhatsApp opens ready to send.

## Workers and roles
The master owns the shop. Admins can do everything except manage the master. Workers record credit, payments,
sales, new customers, products and stock that arrived, send customers their statement or a reminder on WhatsApp,
handle online orders, and leave notes; they cannot see shop totals, the board, prices or discounts.

## Privacy and safety
Phone numbers and personal details are shown on screen but never spoken aloud. The books are append-only:
entries are corrected with a new entry, never deleted. A daily backup is kept. Nothing is saved without a yes.

## Advice on profit
Look at best and slow sellers, products that run out, money stuck in credit and who owes longest, and supplier
rates against selling prices. Reorder fast movers before they run out, chase old credit with reminders, and
avoid overstocking slow movers.
