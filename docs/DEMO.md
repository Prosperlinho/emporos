# Emporos demo script (about 4 minutes)

For a recorded video or a live pitch. Tell it as Mama Tunde's story; show the chain at the end.
Use sample mode for 0:00–3:00 (no wallet needed), then the live site.

## 0:00 · The problem (15s)
"Mama Tunde runs a provisions shop in Surulere. Every week she phones suppliers, compares prices in her head, and pays before the goods arrive, hoping they do. Emporos does that work for her, and makes paying safe."

Scroll the landing page slowly: the device turns and splits into the shop's phone and the supplier's terminal; the statement lights up word by word. Click **Try with sample data**.

## 0:25 · She speaks the order (30s)
Tap **🎙 Speak your order** and say, in Pidgin:
> Abeg I need fifty bags of rice, no pass two million naira, make e reach Lagos before five days.

Point at **You said (Pidgin): …** and **Understood**: item, quantity, budget, area, deadline from one voice note.

## 0:55 · Best supplier, with reasons (35s)
Point at **Ada Grains, ₦1,840,000** and its badge **41 deliveries · 98% confirmed**. Read two reasons aloud. Open **All quotes**: Sahel Foods ruled out for missing the deadline and with a poor delivery record; Delta for stock.
Point at the **price tile**: "Rice is up 6.7% in 30 days." Tap **Set alert**.

## 1:30 · Pay on delivery (35s)
"It's under her weekly limit and Ada is trusted, so Emporos pays on its own." Let the countdown run. Open the receipt:
**🔒 ₦1,840,000 is locked until delivery.** "Ada can see the money is there. Mama Tunde taps **Goods arrived** when the rice comes, and only then is Ada paid. If something's wrong, **Report a problem** freezes it." Tap **Goods arrived: release**.

## 2:05 · Buy together (40s)
Back on Buy, ask for *40 bags of rice, under ₦2m, Lagos, 5 days*. Under **Or buy together**: "4 shops nearby have pledged 160 of 200 bags at ₦34,000 instead of ₦36,500." Join with 40: the group fills. Tap **Pay my share**: each shop's share is locked separately until its own delivery.
Show **Share on WhatsApp** and the invite page (`/g/rice-lagos-sample`): "This is how traders already coordinate."

## 2:45 · Never run out (15s)
On the Buy page: **Restock soon · rice every ~9 days · due in 1 day · Reorder**. One tap fills her usual order.

## 3:00 · Built on Celo (50s)
Switch to the live site:
- **Sign up** at `/start`: shop name, weekly limit, fingerprint. No wallet, no seed phrase.
- **Account → Auto-pay:** the weekly limit is locked on-chain with an Altana session key.
- **Agent directory** (`/agents`): agent **#10142**, registered in the ERC-8004 Identity Registry.
- **Escrow contract** [`0xa056…79c5`](https://celoscan.io/address/0xa056f5c60ac2c9bfa7ac51ece0b0dd76b0a779c5) on Celoscan: every supplier's record is readable on-chain.
- Open a transaction's input data, ending in `celo_353ee8cf4cbc`: every Emporos transaction is attribution-tagged.
- `/api/status`: everything that's switched on.

## 3:50 · Close (10s)
"Say what your shop needs. Emporos buys it from the best supplier, pays only when it arrives, and helps small shops buy like big ones."
