# Emporos

**Tell it what your shop needs. It buys from the best supplier and pays in naira (cNGN) on Celo, within the limit you set.**

🔗 **Live:** https://emporos-mu.vercel.app · **Agent directory:** https://emporos-mu.vercel.app/agents

Emporos uses live supplier listings and Celo mainnet. A buyer account and connected database are required; buyers can sign up for a shop or for personal use, and payments are real. The legacy CLI's optional paid research is mainnet-only, capped at 0.01 USDC, and blocked unless `ALLOW_UNTAGGED_X402=1` is deliberately set; it also requires a separate typed confirmation.

Small shops in Nigeria restock by phoning suppliers, comparing prices in their heads and paying in cash or by transfer. Emporos is a restocking agent that does that work: the owner types or **speaks** a request the way they'd tell a supplier, and the agent finds the best quote, explains why, and pays the supplier in cNGN. It pays on its own within a weekly limit the owner sets; anything over that waits for the owner's fingerprint.

**What's different from other procurement agents:**

| | |
| --- | --- |
| 🔒 **Pay on delivery, enforced by a contract** | Payment is locked in an escrow on Celo until the shop confirms the goods arrived, and every outcome builds the supplier's **on-chain delivery record**, which drives the ranking. |
| 🤝 **Buy together** | Nearby shops pool the same item to reach a supplier's wholesale price, via share links built for WhatsApp trader groups. Nothing is paid unless the group fills. |
| 💬 **Delivery chat** | Buyer and supplier can coordinate in a shared order chat while delivery is in progress. |
| 🎙 **Voice orders in Pidgin, Yoruba, Hausa, Igbo or English** | "Abeg I need 30 bags of rice, no pass 1.5 million…" becomes a structured order. |
| 📈 **Thinks ahead** | Price trends and alerts per item, and "restock soon" from each shop's own reorder rhythm. |
| 👆 **No crypto knowledge needed** | Fingerprint / Face ID sign-up, a naira "Emporos balance", limits locked on-chain with Altana. |

---

## Get started

1. Open **https://emporos-mu.vercel.app** and create a buyer account with a passkey, or sign in.
2. Set your business location, spending limits, and trusted suppliers.
3. Add a supplier listing or choose from the live supplier catalog.
4. Describe the item, quantity, budget, delivery area, and deadline. Emporos compares available suppliers and explains its recommendation.
5. Review and approve the purchase, or enable auto-pay within your limits. Payments use cNGN on Celo mainnet.
6. Track delivery from the order receipt. The buyer and supplier can message while an order is in delivery.

For a new Emporos balance, verify the saved passkey first, send only a small test deposit, and confirm a withdrawal of up to ₦500 to a wallet you control before adding more. Keep larger funds elsewhere until that test succeeds. A test passkey check cannot prove on-chain signing before the first funded transaction.

Suppliers can open **Sell to shops** at `/supplier` and choose **Create an account**. Supplier signup creates a supplier profile without requiring a buyer shop. For an Emporos passkey payout account, verify the passkey and confirm a small test withdrawal (up to ₦500) before relying on it for incoming payments; custom wallet withdrawals must be sent from that wallet's own app.

---

## On-chain proof (Celo mainnet)

| What | Evidence |
| --- | --- |
| ERC-8004 agent registered from the app | Agent **#10142** (Tesy foodstore, Enugu) in the Celo Identity Registry `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` |
| Registration transaction | [`0x9afc5ea2…f119`](https://celoscan.io/tx/0x9afc5ea2283e96387d1516c812d0d49344f3a9adabd1fa52ee9e99a41323f119) |
| ERC-8021 attribution tag on that transaction | calldata ends with `celo_353ee8cf4cbc` (open the tx on Celoscan → Input Data) |
| Agent registration document (tokenURI) | [`/api/agent-registration?wallet=0x0120…af92`](https://emporos-mu.vercel.app/api/agent-registration?wallet=0x012075c3729c5CBf03227e287EF8aa381c34af92) |
| Public directory of registered agents | https://emporos-mu.vercel.app/agents |
| Live configuration (no secrets) | https://emporos-mu.vercel.app/api/status |
| Pay-on-delivery escrow (EmporosEscrow) | [`0xa056f5c60ac2c9bfa7ac51ece0b0dd76b0a779c5`](https://celoscan.io/address/0xa056f5c60ac2c9bfa7ac51ece0b0dd76b0a779c5), token cNGN, deployed in [`0xcf428772…ad82c`](https://celoscan.io/tx/0xcf428772b04e6933c43a286fd3607078b5d2c64ff29e91149c847d61f18ad82c) with the attribution tag |

Every transaction Emporos signs (supplier payment, USD₮→cNGN swap and approval, CELO pool transfer, agent registration, session grant/revoke, wallet sweep) carries the attribution suffix. A transaction cannot be sent without the code configured.

---

## What makes it different: pay on delivery, with a record nobody can fake

Shops won't pay before goods arrive; suppliers won't deliver before they're paid. Emporos locks the payment in an **escrow contract on Celo** (`contracts/EmporosEscrow.sol`):

1. Ordering locks the cNGN for that order. The supplier can see it's there.
2. The shop taps **Goods arrived** to release it, or it auto-releases a couple of days after the promised date.
3. **Report a problem** before then freezes it until the arbiter settles it or the supplier refunds.
4. Every outcome updates the supplier's **on-chain track record** (completed, confirmed, disputed, refunded). The agent ranks suppliers with it (20% of the score) and shows it on every quote. Any shop or agent can read it from the contract.

The contract is dependency-free, compiled with solc 0.8.39 (optimizer 200, EVM paris), and covered by 13 end-to-end tests on an in-memory EVM (`contracts/test/escrow.test.mjs`): funding, duplicate and invalid orders, buyer-only confirmation, the atomic transfer-and-lock path, release timing, disputes ruled both ways, late disputes, supplier refunds, solvency and arbiter control. Smart wallets lock with one atomic `transfer + open`; regular wallets `approve` the exact amount and `fund`.

---

## Buy together: wholesale prices for small shops

Suppliers can add a **bulk price and minimum** to any product (e.g. ₦34,000/bag if 200+ bags are ordered together). Shops **pledge** to a group order with their own quantity. Groups are found next to the "buy alone" recommendation, on the Buy page, or through a **share link** (`/g/<code>`) made for WhatsApp trader groups. Nothing is paid until the pledges reach the minimum; then each shop pays **its own share** at the bulk price into the pay-on-delivery escrow, automatically within its limits or with one tap, and each delivery releases separately. If the group doesn't fill by its closing date, nobody is charged. Members see only counts, never other shops' names. (`lib/groups.ts`, `components/GroupCard.tsx`, `groups` and `group_members` tables.)

---

## Order by voice, in your language

Tap **Speak your order** and say it in **Nigerian Pidgin, Yoruba, Hausa, Igbo or English** ("Abeg I need 30 bags of rice, no pass 1.5 million, make e reach Ikeja before Friday"). The browser converts the recording to 16 kHz WAV (`lib/wav.ts`), Gemini transcribes and translates it (`lib/voice.ts`), and the English sentence goes through the same validated parser. The shop sees "You said (Pidgin): …" next to what Emporos understood.

---

## The agent thinks ahead

- **Price watch:** every recommendation shows the item's best price over 30 days (a stat tile with a sparkline) and whether it's rising. Shops set alerts for a target price. Suppliers' price changes are recorded automatically (`price_history`), and `GET /api/prices?item=` exposes the trend.
- **Never run out:** Emporos learns each item's reorder rhythm from past orders ("rice every ~9 days") and shows **Restock soon** with a one-tap reorder of the usual request.

---

## How it uses Celo and partner tech

| Technology | Where | What it does |
| --- | --- | --- |
| **cNGN** (`0xF6829D…271a4f`, verified on-chain: name/symbol cNGN, 6 decimals) | `lib/payments.ts`, `lib/altana.ts` | Suppliers are paid in naira stablecoin |
| **USD₮ on Celo** | `lib/payments.ts`, `lib/fx/server.ts` | Tops up cNGN when the balance is short |
| **CELO fee pool** | `lib/server/agent-id-sponsor.ts`, `/api/agent-id-sponsor` | Funds only live-quoted CELO shortfalls for auto-pay activation and Agent ID registration; each business has a capped allowance |
| **ERC-8004 Identity Registry** | `lib/erc8004.ts`, `lib/altana.ts`, `app/api/agent-registration` | Each shop's agent gets a public on-chain ID; its document is served by Emporos and self-updates with the ID |
| **ERC-8021 attribution** (`@celo/attribution-tags`, Altana `appCode`) | `lib/chain/tx.ts`, `lib/altana.ts` | Tags every Emporos transaction |
| **Altana agent wallets** (SDK 1.2) | `lib/altana.ts` | The shop's "Emporos balance": a passkey-secured smart wallet. Auto-pay is a session key whose limits are **enforced on-chain**: it may only call `cNGN.transfer`, up to the weekly cap, until expiry. Revocable in one transaction |
| **FX** | `lib/fx/server.ts` | USD₮→cNGN via the 0x Swap API on Celo; requires `ZEROX_API_KEY` |
| **LLM** (any OpenAI-compatible API; we run Gemini Flash-Lite) | `lib/llm.ts` | Turns plain language (incl. Nigerian English, "two dozen", "1.5m", "next week") into fields. Schema-validated, never authorizes payment, falls back to a rule-based parser |

---

## How the agent decides

- **Eligibility** (`lib/ranking.ts`): enough stock, meets the deadline, within budget, delivers to the area, has a payout account.
- **Ranking:** price 50%, delivery speed 20%, reliability 20% (on-chain delivery record, nudged for verified suppliers), stock headroom 10%. Every pick comes with written reasons and the list of quotes it ruled out and why.
- **Auto-pay rules** (`lib/rules.ts`): per-order limit, weekly (or daily) cap, trusted supplier, an active unexpired agent key, the key's own cap, and the supplier on the agent's allowlist. All must pass; otherwise the owner approves.
- **Safety:** a sent-but-unconfirmed payment keeps its hash and is never resent automatically; swaps approve exactly the amount needed; payments are locked until setup (shop, limit, balance, auto-pay + agent ID) is finished.

---

## Built for shop owners, not crypto users

- **Sign up with fingerprint or Face ID** (WebAuthn passkeys). No password, no seed phrase, no browser wallet. Crypto-wallet sign-in (SIWE) and email codes are available under "Other ways".
- **Flexible start:** choose shop buyer, personal buyer (no shop name or location required), or supplier. Buyers set a weekly limit before securing the account.
- **Plain language:** "Emporos balance", "weekly limit", "trusted suppliers", "proof of payment". Chain details live under "Technical details".
- **Suppliers** create their own account and profile at `/supplier`, list products, prices, stock and delivery days, and can create a fingerprint-protected payout account instead of pasting a wallet address.
- Mobile-first; motion respects `prefers-reduced-motion`.

---

## Honest limitations

- **Topping up needs a configured route.** Shops can top up cNGN directly; USD₮→cNGN swaps require `ZEROX_API_KEY` in the server environment and available cNGN liquidity. A bank-transfer on-ramp partner is the main missing piece.
- **Altana passkey wallets need a first transaction.** The SDK registers the admin key in its on-chain KeyStore on the first action. Emporos saves the passkey's public recovery handle locally so a new wallet can complete that first action after funding. Older wallets created before this recovery data was saved may require Altana support; do not fund a replacement wallet until the existing balance is recovered.
- **The optional CELO fee pool is server-funded.** Configure a dedicated low-balance wallet with `AGENT_ID_SPONSOR_PRIVATE_KEY` and set `AGENT_ID_SPONSOR_MAX_CELO` in the server environment. Emporos quotes the Altana relay fee and sponsors only the shortfall, with a lifetime cap per business. Pool transfers and registration actions carry the project's attribution tag. The pool does not fund ongoing agent payments.
- **Supplier recipients are checked by Emporos**, not on-chain: Altana restricts the contract and function (`cNGN.transfer`) and the amount, not the recipient.
- Two passkey prompts exist (sign-in and the Altana balance) because they are separate systems.
- **Escrow disputes are settled by one arbiter** (the deployer's wallet) for now. A multi-party or reputation-weighted resolution is future work.
- **Group pledges are not binding.** A member can fail to pay when a group fills; the supplier then delivers to those who paid.
- **Voice orders take ~10–15 s** (Gemini transcribes and translates the audio), and were tested with synthetic voices; real accents in noisy shops need field testing.
- **Price history starts when suppliers list.** Trends fill in as live supplier data accumulates.

---

## Run it locally

```powershell
npm install
Copy-Item .env.example .env.local   # configure live services before using the app
npm run dev                         # http://localhost:3000
npm test                            # parser, money, ranking and rules tests
```

Production uses Vercel with Neon Postgres (tables are created automatically). See `.env.example` for every setting: `DATABASE_URL`, `NEXT_PUBLIC_ATTRIBUTION_CODE`, `NEXT_PUBLIC_CNGN_ADDRESS`, `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL`, `ZEROX_API_KEY`, `ADMIN_WALLETS`, optional `RESEND_API_KEY`.

## Repo layout

```text
app/                  Landing, /start, /login, /app (Buy, Orders, Suppliers, Account, Add money), /supplier, /agents, /api/*
components/           App state, payment hook, landing sections, shared UI, logo
lib/                  parse, ranking, rules, money (tested); payments, FX, Altana, ERC-8004, data stores
lib/server/           Postgres, sessions, passkeys, validated data layer (server only)
src/                  Original CLI prototype (USDC + @celo/buy research)
```
