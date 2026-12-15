# Organizer Dashboard — end-to-end guide

> `dashboard.gembaticket.com` — the workspace an event organizer uses to launch an event on GembaTicket, sell tickets, staff the gates, and steer on-chain state after deploy.

This document describes every screen the organizer sees, in the order a first-time user meets them, and what happens behind each click. For the underlying paid-chain-action mechanics, see [`CHAIN_ACTIONS.md`](./CHAIN_ACTIONS.md).

---

## 1. Sign-up & sign-in

### Register

`POST /api/auth/register { email, password, name, company?, wallet?, turnstileToken? }`

- Server validates inputs, checks email/wallet uniqueness, then emails a 6-digit OTP (Redis, 10-min TTL, 30s resend cooldown). **No DB row is written yet** — abandoned signups leave nothing behind.
- UI prompts for the code → `POST /api/auth/register-verify-otp { email, password, name, company?, wallet?, phone?, code, intent? }` → re-runs uniqueness checks, creates the account with `verified=true`, returns `{ token, organizer }`.

#### 🔑 Buyer or organizer? (т.22б, 2026-10-31)

The storefront and this dashboard share ONE registration endpoint, so the role cannot be inferred from
the request — the dashboard sends `intent: "organizer"` deliberately and everything else produces a
**buyer** account. `Organizer.role` is `buyer` by default; `buyer | organizer | admin`.

A buyer account holds tickets. It cannot open any part of this dashboard: `requireOrganizer` sits on
every `/api/dashboard/*` group and on every authenticated event write (create, deploy, PATCH,
share-promo, promo-type, edit/request-otp, the ownership routes), plus `/api/stats` and
`/api/tickets/event/:id`. The answer is `403 { code: "organizer-required" }`, and the dashboard renders
one page — "This is a buyer account" — instead of a sidebar full of dead links.

The body can never NAME the role: `{ role: "admin" }` in a signup is ignored. The only way across is
deliberate:

`POST /api/auth/become-organizer { confirm: true, company? }` → `{ token, organizer, changed }`

`confirm: true` is required (a stray POST cannot flip an account), the switch is logged, and the answer
carries a **fresh token** — the role is a JWT claim, so the old token keeps being refused until the app
swaps it. An `admin` is never downgraded; calling it on an account that is already an organizer returns
`changed: false` and a matching token.

### Log in

Three routes coexist on the same login card:

1. **Email + password** — default. If the account has `otpLoginDisabled=false` (default), the server returns `{ otpRequired: true }` and sends a 6-digit code; UI then calls `/login-verify-otp` to exchange `(email, password, code)` for a JWT. OTP-at-login can be disabled once logged in via *Account → Security*.
2. **Sign-In With Ethereum (SIWE)** — for organizers who have connected a wallet. `GET /api/auth/nonce` → wallet signs → `POST /api/auth/wallet-login` → JWT. SIWE bypasses OTP entirely.
3. **Ghost-wallet login** — the dashboard never routes organizers here, but the API recognises `0x…@wallet.gembaticket.com` ghost addresses created by guest purchases and skips OTP for them so they can be upgraded later.

### Account screen

- Toggle OTP-at-login (`POST /api/auth/otp-login-pref`).
- Show connected wallet (if any).
- Show pending ghost-account merges.

---

## 2. Home — events list

After sign-in, the landing page is `/events`.

`GET /api/dashboard/events` returns the organizer's events with counts (paid tickets, activated tickets, zones, scanners). Each card shows:

| Badge | Meaning |
|---|---|
| **Created** (`PENDING_PAYMENT`) | Saved, not deployed yet. Deploy is free while fees are off; the name is historical. |
| **DEPLOYING** | IPFS upload + `createEvent` + `setupEvent` + role hand-off on-chain. Deploys are queued one at a time. Dashboard polls every 5s. |
| **ACTIVE** | Contract deployed and live. Sale may or may not be toggled on. Shows when it will end on its own. |
| **ENDED** | Ended **automatically** once the last entry window closed (`endEvent()` on-chain). Sales and the gate are closed. |
| **CANCELED** | Canceled by the organizer (§11). Tickets void, buyers e-mailed, refunds automatic or manual as chosen. |

A `+ New event` button opens the creator wizard.

---

## 3. Create event (wizard)

Three steps on the same page:

1. **Event info** — name, description, venue, date & time, the venue's **time zone**, poster image (the NFT artwork), contract type (`ERC721` single supply / `ERC1155` several ticket types, locked after save).
2. **Ticket types** — name, price, supply, zone, and the **entry window** (valid from / until) each type is admitted in.
3. **Review & create** — `POST /api/events` (multipart). Every time is sent as the venue's wall-clock plus the zone; the server converts it (`toInstant`). An organizer abroad still types venue time.

Saving returns to the event detail page.

---

## 4. Event detail page (pre-deploy)

Visible while `status=PENDING_PAYMENT` (shown as *Created*):

- **Event details** — date, time, venue (changes are 2FA-confirmed, see §6).
- **Ticket types** and **Zones** (§5).
- **Deploy Event** button.

### Deploy

`POST /api/events/:id/deploy` — free while `FEES_ENABLED=false` (returns `{ free: true, deploying: true }`); the backend deploys directly:

```
handleDeployPayment (one at a time — Redis lock on the deploy key, shared with the chain worker):
  1. upload event metadata → IPFS
  2. PlatformRegistry.createEvent(...)        → clone of the current template
  3. setupEvent(ticketTypes)                   → locks the platform setup phase
  4. Event.status = ACTIVE, contractAddress saved
  5. role hand-off: relayer / operator / platform keys, ownership → cold owner key
```

The dashboard polls `GET /api/events/:id` every 5s until ACTIVE. A stalled or failed deploy is resumed onto the same clone by the chain worker.

**Paid mode (dormant, `FEES_ENABLED=true`):** the endpoint first creates a GembaPay charge (`orderId "deploy-…"`, default €10) and deploys on `payment.completed`. A paid deploy that fails 3 times is **refunded** automatically and the organizer notified.

---

## 5. Zones

Zones are named, colored gates (`VIP`, `Ground`, `Backstage`…). Each zone has a unique integer `level` within an event. Ticket types reference a zone by level; scanner devices carry an allowed-level array.

### UI

- **Zone editor card** on event detail — list + inline add/edit/delete.
- Color chip, name, level. The level is used on-chain (baked into `TicketType.zoneLevel`) so changing it after deploy is a chain action, not a DB edit.

### API

```
GET    /api/dashboard/events/:eventId/zones
POST   /api/dashboard/events/:eventId/zones   { name, color?, level }
PUT    /api/dashboard/zones/:id               { name?, color? }
DELETE /api/dashboard/zones/:id
```

Validation enforces `@@unique([eventId, level])` on the Prisma side.

---

## 6. Event detail page (post-deploy)

Once `status=ACTIVE`, the page grows three new panels plus the chain-action history. The top of the page shows:

- Contract address (linked to Etherscan).
- Operator address (editable via OperatorPanel).
- Sale status + toggle button.
- IPFS hash.

### 6a. SupplyPanel

The behaviour branches by contract type.

**ERC-721** — one card showing:

- Minted / max supply — NFTs really minted (claimed), not sales.
- **Reserved, awaiting payment** — tickets held by unfinished checkouts (30 minutes), shown when there are any.
- *Increase supply* form → `increaseSupply({ additional: N })`.

**ERC-1155** — one row per ticket type:

- Name, typeId, minted / max, active/inactive badge.
- *Add N* form → `increaseTypeSupply({ typeId, additional })`.
- *Toggle* button → `toggleTicketType({ typeId })`.

Below the rows, an *Add new ticket type* form (auto-calculates the next `typeId`, asks for `name`, `maxSupply`, `zoneLevel`) → `addTicketType({ typeId, name, maxSupply, zoneLevel })`.

Every one of these buttons opens the **shared** [`ChainActionPaymentModal`](#7-chain-action-payment-modal).

### 6b. OperatorPanel

Collapsible *Advanced* panel. Two actions — both **free** (no GembaPay charge):

| Action | What it does |
|---|---|
| *Set operator* | `setOperator({ operator: address })` — rotate platform relay to any address. |
| *Revoke operator* | `renounceOperator()` — after this, the organizer must sign future changes themselves. |

Still routed through the payment modal for UX consistency — the modal short-circuits payment when the backend responds with `paid=false` and no `paymentUrl`.

### 6c. Sale toggle

A single button on the event header → `toggleSale({})`. Free while fees are off (paid mode, dormant: gas + €5). This is the most-used chain action; it flips `Event.saleActive` both on-chain and (after receipt) in Prisma.

### 6d. ActionHistory

`GET /api/dashboard/events/:eventId/actions` (last 100). Each row:

| Column | Source |
|---|---|
| fn | `action.fn` |
| args | pretty-printed from `action.args` JSON |
| status | `AWAITING_PAYMENT` / `PAID` / `SUBMITTED` / `CONFIRMED` / `REVERTED` / `REFUNDED` / `FAILED` / `RETRIED` |
| when | `createdAt` |
| cost | `estimatedEur` (or *free*) |
| tx | Etherscan link if `txHash` is set |
| retry | button shown for `REVERTED` / `REFUNDED` rows (see §8) |

In-flight rows (`AWAITING_PAYMENT`, `PAID`, `SUBMITTED`) are polled every ~6s until terminal.

---

## 7. Chain-action payment modal

> Fees are currently **off** (`FEES_ENABLED=false`): every action is free and the modal skips payment. The paid flow below is dormant; when it is on, a reverted paid action is refunded through GembaPay's refunds API.

`ChainActionPaymentModal.jsx` is the single UI everything routes through. Two steps:

### Step 1 — estimate

`POST /api/dashboard/events/:eventId/actions/estimate { fn, args }` returns:

```json
{
  "fn": "increaseSupply",
  "paid": true,
  "gasUnits": "64123",
  "gasEth": "0.0042",
  "gasEur": "11.76",
  "feeEur": "5.00",
  "totalEur": "16.76",
  "eurPerEth": 2800
}
```

The modal renders the breakdown. For free actions (`setOperator`, `renounceOperator`), the cost block is replaced with an "Operator rotation is free" notice.

### Step 2 — submit

`POST /api/dashboard/events/:eventId/actions { fn, args }` creates the action row and, for paid ones, a GembaPay invoice.

- **Paid**: response `{ action, paymentUrl, estimate }`. The modal opens `paymentUrl` in a new tab. From here the flow is the GembaPay checkout → webhook → ChainJob → receipt → Prisma mirror + email.
- **Free**: response `{ action, paymentUrl: null, estimate }`. The action is already marked `PAID` server-side and the ChainJob was enqueued in the same request.

In either case, the modal polls `GET /api/dashboard/actions/:id` every ~4s and shows progress: *Awaiting payment → Payment received → Submitted to chain → Confirmed* (or *Reverted / Refunded*). On `CONFIRMED`, the parent page fires its `onActionDone()` callback to reload the event + action history.

---

## 8. Free retries

Transient chain failures (RPC hiccup, competing-block revert) reach `REVERTED` → refund flow → `REFUNDED`. The ActionHistory row exposes a *Retry* button.

- `POST /api/dashboard/actions/:id/retry` creates a **new** action with `retryOfId = parent.id`, `feeEur=0`, `estimatedEur=0`, `status=PAID`.
- Parent row flips to `RETRIED` and loses its retry button.
- The new action runs through the worker with no checkout.

This matters because we do not want to charge an organizer twice for what amounts to one logical operation.

---

## 9. Scanners tab

Scanner devices authenticate gate staff against `/api/scanner/*`. From the dashboard:

### Create a scanner

`POST /api/dashboard/scanners { eventId?, label, zones?, activeFrom?, activeUntil? }`:

- `eventId` optional — omit for an all-events master key.
- `zones` is an array of zone levels the device is allowed to admit.
- `activeUntil` must be in the future (empty = no end). The calendar button of a scanner changes it later (`PATCH …/validity`); an expired scanner carries an **expired** badge and cannot be paired.
- Response includes `apiKey` (plain, shown **once**). Written to the DB as:
  - `apiKeyHash` (bcrypt, hot-path compare on `/api/scanner/auth`).
  - `apiKeyPrefix` (first 8 chars, indexed — narrows the bcrypt candidate set to ≤5 rows).
  - `apiKeyEnc` + `apiKeyNonce` (AES-256-GCM ciphertext of the full key — lets the dashboard re-reveal later).

### Re-reveal

`POST /api/dashboard/scanners/:id/reveal` decrypts the ciphertext, writes a `ScanLog { action: "reveal" }` for audit, and returns the plain key. The master AES key is `SCANNER_KEY_SECRET` (32-byte hex), held only by the signing service `gembaticket-signer` (I6, 08.12.2026), which does the decryption.

### Logs / revoke

`GET /api/dashboard/scanners/:id/logs` shows the device's scans. `DELETE /api/dashboard/scanners/:id` sets `revokedAt=now()` — the hot-path check refuses revoked devices immediately. To change a device's zones, revoke it and create a new one.

### How staff use it

1. The organizer sends the plain `apiKey` to the gate operator.
2. Operator opens `scanner.gembaticket.com`, pastes the key → PWA stores it in IndexedDB.
3. `POST /api/scanner/auth { apiKey }` → short-lived scanner-JWT bound to the device.
4. Scans call `/api/scanner/scan` (preview) and `/api/scanner/activate` (admit). With no network the PWA validates against its **offline snapshot** (`/api/scanner/snapshot`) and replays its door decisions via `/api/scanner/sync` when the network returns; a ticket admitted elsewhere in the meantime comes back as a flagged *conflict*.
5. Canceled or ended events and canceled / refunded tickets are refused at the gate (online, and offline after the next snapshot).
6. **One offline entry right per ticket** (2026-10-21): the tickets are split between the event's active scanners; offline, a scanner admits only its share, and a right moves to another gate only after its holder hands it back. A gate whose scanner is offline keeps its tickets until it reconnects — **revoke a lost device** to free them.

---

## 10. Tickets tab

`GET /api/dashboard/events/:eventId/tickets?limit=…&status=…&search=…` returns a paginated list. Columns:

| Column | Value |
|---|---|
| # | Ticket number |
| Status | PENDING_PAYMENT / PAID / MINTING / MINTED / CLAIMED / ACTIVATED / CANCELED / REFUNDED |
| Buyer | email, wallet (if claimed) |
| Type / Zone | ticket type + zone chip |
| Paid | price actually paid (+ the discount code, if any) |
| Refund | **Refund** button for a paid, not-yet-refunded ticket (§11) |

Search is substring on email / claim code. **Export CSV** downloads every ticket of the event (`GET /api/dashboard/events/:id/tickets.csv`): type, zone, buyer, list price, discount code, discount, paid, NFT claim, purchase / scan / cancel / refund times in the venue's zone, refund status. Abandoned checkouts are left out.

### Discount codes

The **Discount codes** card on the event page: create a code (e.g. `EARLY20`) — percent 1–99 or a fixed amount off each ticket, for all or selected paid ticket types, an optional limit (counted in tickets) and an expiry (venue time). Each code shows its uses (`used 3 / 3`). A code can be switched off at any time; an unused code can be deleted, a used one only switched off. Buyers see a *Discount code* field only while the event has an active code; the price is always recomputed on the server, inside the purchase transaction. Free entry stays with promo tickets — a code cannot bring a ticket below 0.50.

---

## 11. Ending, cancelling and refunds

- **End** — automatic. When the last entry window of the event closes (a ticket type without a window counts the event date + 24 h), a background job marks the event ENDED and calls `endEvent()` on-chain. Sales and the gate close; holders keep their NFTs. The event page shows *Ends automatically …* while it is live.
- **Cancel** — *Cancel event* button (2FA). The organizer chooses:
  - **automatic refunds** — every paid order is refunded in full from the organizer's own GembaPay account (`POST /api/v1/refunds`, idempotent per order). The organizer's GembaPay API key needs the **`refunds:write`** permission; otherwise the banner explains it and offers **Retry refunds**;
  - **manual refunds** — buyers are told the organizer will refund them; with GembaPay's `payment.refunded` webhook switched on, each full refund made in GembaPay marks the tickets refunded. **Refund everyone now** switches to automatic later.

  Every ticket is voided, every buyer e-mailed (with the organizer's message), the contract marked canceled (`cancelEvent()` by the platform role key, once per contract). A payment that arrives after the cancel is refunded too.
- **Refund one ticket** — the *Refund* button in the tickets table (2FA): the price paid for that ticket, from the organizer's GembaPay account; the buyer is e-mailed and the gate refuses the ticket. Works on live and canceled events.

---

## 12. Rate-limits the organizer will meet

| Where | Limit |
|---|---|
| `/api/auth/*` | 20/min per IP |
| OTP send | 5/min per IP, 30s cooldown per email |
| Ticket `/buy` | 10/min per IP (matters for ops testing) |
| Scanner `/scan`, `/activate` | 120/min per scanner |

Chain-action endpoints inherit the auth limit only (no separate gate — GembaPay is the economic brake).

---

## 13. Glossary

| Term | Meaning |
|---|---|
| **Operator** | Platform signer that executes organizer-initiated chain writes on their behalf. See [`CHAIN_ACTIONS.md`](./CHAIN_ACTIONS.md). |
| **Ghost wallet** | Deterministic `0x…@wallet.gembaticket.com` organizer row created when a guest checks out. |
| **Zone level** | Integer that both ticket types and scanners carry — a scanner admits a ticket iff its zones array contains the ticket type's zone level. |
| **Claim hash** | `keccak256(eventContract, tokenId, secret)` prefix; used in `/ticket/:claimHash` URLs so tickets can be shared without leaking full ownership data. |
| **Action fn** | One of seven strings the backend whitelists: `increaseSupply`, `increaseTypeSupply`, `addTicketType`, `toggleTicketType`, `toggleSale`, `setOperator`, `renounceOperator`. |

---

## 14. Where to look next

- [`CHAIN_ACTIONS.md`](./CHAIN_ACTIONS.md) — full pipeline for the paid chain actions.
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — how the dashboard fits into the wider system.
- [`API.md`](./API.md) — every endpoint referenced here.
- [`OTP_FLOW.md`](./OTP_FLOW.md) — the login OTP shape.
- [`DEPLOYMENT.md`](./DEPLOYMENT.md) — how the dashboard gets built + shipped to the Raspberry Pi.


## Event end and pairing a scanner (2026-10-22)
- The create form has **Starts** and **Ends** (venue time). Ticket entry windows can be shorter than the event, never longer; the event ends on its own at the end time (editable later with 2FA).
- **Scanners → Pair a device** shows a one-time QR (10 minutes); scanning it with the gate phone signs the scanner app in.
