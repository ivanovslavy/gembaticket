# GembaTicket

**A modern web3 ticket-sales platform — completely free.** GembaTicket lets organizers sell tickets online and receive the proceeds directly into their own balances at the moment of purchase. It removes printed paper tickets, gives organizers **full control over access to the event's different entrances/gates**, and leaves a **permanent NFT keepsake** in the hands of attendees. Buyers pay by card or PayPal via GembaPay, and every ticket is an ERC-721 or ERC-1155 multi-page NFT on **GembaBlockchain**. Rotating QRs at the gate, tiered tickets (Early Bird / Regular / VIP / Stage), per-zone scanners, and a workflow where the platform signs on the organizer's behalf so no Web3 knowledge is required.

> **0 fees.** GembaTicket is a next-generation, blockchain-based platform that runs on **GembaBlockchain** and charges **no platform fees, no commissions, no hidden costs**. The only transaction costs come from the payment provider: GembaPay (standard **1% + €0.20 per transaction**), plus Stripe/PayPal's own fees on card and PayPal payments. See the [Terms](https://gembaticket.com/terms) and [Refund Policy](https://gembaticket.com/refund).

> **GembaBlockchain — our own EVM-compatible Layer-1, with ~0 gas fees** (public testnet). The blockchain is an **invisible layer**: the backend signs transactions when needed, so attendees and organizers **never deal with wallets, gas, or signing** — a modern, user-friendly experience.

> **No account needed for attendees.** Buyers receive their ticket **directly by email** and open it from there **without creating an account**. Each ticket is a **multi-page NFT** — event poster image, on-chain event details (date, venue, ticket type), and an interactive QR page — optionally claimable to a self-custodial wallet.

> This repository is the **public home for GembaTicket's documentation, smart-contract source + audits, and deployment artifacts**. Backend, frontend, and scanner application source are maintained privately.

[![Chain](https://img.shields.io/badge/chain-GembaBlockchain-4F46E5)]()
[![Fees](https://img.shields.io/badge/platform%20fees-0-10B981)]()
[![Standards](https://img.shields.io/badge/standards-ERC--721%20%7C%20ERC--1155-4F46E5)]()
[![Solidity](https://img.shields.io/badge/solidity-0.8.28-363636)]()
[![OZ](https://img.shields.io/badge/OpenZeppelin-5.4-4E5EE4)]()
[![Pattern](https://img.shields.io/badge/proxy-EIP--1167%20minimal-6366F1)]()
[![Upgradeability](https://img.shields.io/badge/upgrade-not%20upgradeable-8B5CF6)]()
[![Payments](https://img.shields.io/badge/payments-GembaPay-10B981)]()

---

## What is GembaTicket?

Event ticketing built for organizers who don't touch wallets, and for attendees who never have to.

- **Organizers** hold an **organizer account** — one `Organizer` table, one login, but two roles (see *Accounts and roles* below). They log in with **email + password (Web2) or their Web3 wallet via Sign-In With Ethereum (SIWE)**, create events on the dashboard **for free**, and get a real on-chain contract for their event. Every supply change, sale toggle, or new ticket type is an on-chain action signed by the platform's operator address on their behalf — **no platform fee, only negligible network gas**. No wallet required. **Two-factor authentication** (email code or authenticator app) and **in-dashboard notifications** are built in.
- **Attendees** buy tickets by card or PayPal through GembaPay. Each paid ticket is minted to a "ghost wallet" the system creates from their email. They can later claim the NFT to any real wallet, or just use the rotating-QR at the door and forget it's on-chain.
- **Gate staff** open a PWA on a phone, paste a one-time key, and scan. QR payloads rotate every 30 seconds so a screenshot can't be reused. Zone restrictions (`zoneLevel`) are enforced server-side.

## How it works

```
 ┌─────────┐ Web2 / Web3  ┌─────────────┐          ┌────────────┐
 │Organizer│─────────────▶│  Dashboard  │─────────▶│ GembaPay   │  0 platform fees
 └─────────┘              │ (React SPA) │          │  checkout  │  (GembaPay fee only)
       ▲                   └──────┬──────┘          └─────┬──────┘
       │  confirmed emails        │                       │ webhook
       │                          ▼                       ▼
 ┌─────┴────────┐         ┌───────────────┐        ┌──────────────┐
 │ organizer    │         │   Backend API │◀──────▶│  PostgreSQL  │
 │ mailbox      │◀────────│  Express+Prisma│        │  + Redis     │
 └──────────────┘         └───────┬────────┘        └──────────────┘
                                  │
                                  ▼
                         ┌──────────────────┐        ┌────────────────┐
                         │ chain worker +   │───────▶│ EventContract  │
                         │ event listener   │        │ (ERC-721/1155) │
                         └──────────────────┘        │GembaBlockchain │
                                                     └────────────────┘
                                                              ▲
                    ┌──────────┐  rotating QR         ┌───────┴──────┐
                    │ Buyer    │─────────────────────▶│  Scanner PWA │
                    │ (ghost   │                      │  at the gate │
                    │  wallet) │◀────ticket email─────┤              │
                    └──────────┘                      └──────────────┘
```

A full walk-through lives in [`docs/DASHBOARD.md`](./docs/DASHBOARD.md) and [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).

## Feature summary

### For organizers
- **Dashboard** at `dashboard.gembaticket.com` — create events, manage supplies, configure scanners and zones, see on-chain action history.
- **Web2 + Web3 login** — sign in with email + password, or with a Web3 wallet via Sign-In With Ethereum (SIWE).
- **Two-factor authentication** — optional 2FA at login by **email code** or **authenticator app (TOTP)**; the method is a single setting shown consistently across the dashboard and the storefront.
- **In-dashboard notifications** — a notification bell plus per-event email updates (deploys, sales, chain actions); notification preferences are configurable in Settings.
- **Deploy on demand — free** — spins up a fresh EIP-1167 clone of either `EventContract721` or `EventContract1155` and registers ticket types on-chain. **No deploy fee.**
- **On-chain actions** — increase supply, add a ticket type, toggle a type or the sale; signed by the platform on the organizer's behalf. **No platform fee — only negligible network gas.** Successful ones sync to the database and trigger an email (in the dormant paid mode a failed paid action is refunded automatically).
- **V4 contracts (since 08.12.2026, new events)** — `PlatformRegistryV4` + `EventContract721V4` / `EventContract1155V4`: EIP-712 claims bound to chain, contract, recipient and a deadline; the claim signer and the templates sit behind a 48-hour timelock in a registry administered by an offline cold key; every platform role is fixed in the creation transaction; a keepsake can be claimed after the event (not after a cancellation); a ticket used at the door is minted as used; holders can burn. Older events keep their V3 contracts (`blockchain/deployed/gemba-v4-live.json`).
- **Relay operator** — a role-separated contract model (Owner / Operator / Platform / Relayer / MintSigner) lets the platform act on the organizer's behalf. Every contract is owned by the platform's offline cold key with each role on its own key (checked after every deploy). Ownership never leaves the platform: the organizer works through the dashboard (supply, ticket types, sale on/off, cancel/end with refunds), which the platform executes on chain.
- **Scanners + zones** — provision hardware-agnostic scanners with reversible AES-encrypted keys, scoped to specific zone levels.
- **Offline gates that never let a ticket in twice** — the scanners keep working without network, and each ticket can be admitted offline at only ONE gate (its offline entry right); a right moves to another gate only after its scanner hands it back.
- **Entry QR signed on the attendee's phone** — a non-extractable ECDSA key created by the phone signs the rotating code; scanners, hubs and readers hold only public keys, and an offline entry counts only with the code the guest showed.
- **Venue hub (optional)** — one small box on the venue network decides for every door (within its zones), so with no internet every door admits every ticket exactly once; tested in a virtual venue and on a Raspberry Pi on a real local network with a phone as the door; the scanner shows whether it works through the hub (`docs/HUB.md`).
- **The QR expires with the event** — after the end no door admits it (offline doors stop 40 s early by their own clock), the scanners' offline data drops the event, and the ticket page deletes its code.
- **Discount codes** — percent or fixed amount, per ticket type, with a use limit and expiry; checked on the server inside the purchase.
- **Cancel or let it end** — cancel with automatic or manual refunds (buyers e-mailed, tickets void at the gate); events end on their own when the last entry window closes.
- **CSV export** — every ticket with price paid, discount, NFT claim, scan and refund status.
- **Venue time zones** — every date and time is the venue's local time, wherever the organizer edits from.
- **Organizer API** — `https://api.gembaticket.com/v1/organizer`: an organizer runs its own events from its own server with a secret key per mode (`gt_org_test_…` / `gt_org_live_…`, Settings → API); dangerous actions (cancel, refunds, date / venue, sale and entry windows) are signed with an Ed25519 confirmation key generated in the organizer's browser (we keep only the public key); deploys and dangerous actions are limited per day. Packages npm `gembaticket` and PHP `gembaticket/sdk` 1.5.0. Guide: [docs.gembaticket.com/organizer-api](https://docs.gembaticket.com/organizer-api).
- **Test mode and live mode** (as in Stripe) — a Test / Live switch in the dashboard: test events take only GembaPay test payments, are never listed nor indexed (open by link, with a TEST banner on the page, the ticket and the e-mails), test sales never earn partner commission, and *Delete test data* removes them; live events take only real payments.
- **GembaPay (with KYC) is the payment provider** — organizers register with GembaPay, complete its verification, and add their API keys (a test and/or a live key) + one webhook secret in settings before they can sell (test keys work before verification; until full verification GembaPay limits live volume to €3,000/month and €100/day). Funds settle directly to the organizer (Stripe / PayPal); **refunds are the organizer's decision and are paid from their own GembaPay balance** — from GembaPay's refund dashboard, or from the GembaTicket dashboard: refund a single ticket, or cancel an event with automatic refunds (two-factor confirmed).

### For attendees
- **No account required** — your ticket is delivered **by email** and opens directly from there; signing up is optional. An account you do create on the storefront is a **buyer account** (`role="buyer"`, the default): it holds your tickets and nothing else. Buying never grants organizer tools.
- **Multi-page NFT ticket** — event poster image + on-chain event details (date, venue, ticket type) + an interactive QR page.
- **Invisible blockchain** — no wallet, gas, or signing; the platform handles all on-chain steps for you.
- Card and PayPal (via GembaPay) — no wallet required.
- OTP-verified email before purchase (anti-bot, anti-typo).
- **Optional two-factor authentication** on the account (email code or authenticator app).
- Rotating QR ticket page at `/ticket/:id` — auto-refresh every 30 s.
- Optional "Claim NFT" to any EVM wallet.
- Clear, public **[Terms](https://gembaticket.com/terms)**, **[Privacy](https://gembaticket.com/privacy)** and **[Refund](https://gembaticket.com/refund)** policies; accepting them is required at sign-up.

### For platform operators
- Full on-chain audit trail (`ChainAction` table + GembaScan explorer links per action, `https://testnet.gembascan.io`).
- GembaPay webhook logs with HMAC verification.
- SMS-free operations: all flows are JWT + email OTP.
- **Admin panel sign-in by wallet or by e-mail + password**, with optional two-factor (e-mail code or authenticator app); the e-mail and the wallet can be changed from *My account*.

## Accounts and roles

One `Organizer` table, one login, **two roles**. `Organizer.role` defaults to `"buyer"`:

| Role | How you get it | What it can do |
|---|---|---|
| `buyer` | **The default.** Any storefront signup, or a script/curl registration. | Hold and view tickets. Every organizer surface returns **`403 {code:"organizer-required"}`**. |
| `organizer` | Registering **on the dashboard**, which sends `intent:"organizer"`; or an explicit opt-in afterwards via `POST /api/auth/become-organizer`. | Create events, deploy contracts, run chain actions, provision scanners and zones, read event stats. |
| `admin` | Granted internally only — it can never be requested at signup. | Platform administration. |

The role is never read from the request body (so `"admin"` is impossible to ask for); only the
*intent* is, and anything that is not `intent:"organizer"` produces a buyer. The upgrade endpoint sits
behind authentication and a fail-closed 5-per-hour limiter, and because the role travels in the JWT, a
role change issues a fresh token.

**Buying a ticket never grants organizer tools** — upgrading is always a deliberate, logged step.

## Partners & Catalog API

Any website or app can show GembaTicket events — images, prices, a buy link — with a free, domain-bound key
(live December 2026):

- **Partner profile** in the dashboard (*Partner & API keys*), open to any account: site name, address, kind,
  country, a partner code `P-XXXXXX` carried by every buy link. It is created only after accepting the Terms, the
  Privacy Policy and the [Partner Sales Agreement](https://gembaticket.com/partner-agreement); acceptance is
  recorded (version, time, IP, browser).
- **Public keys** `gt_pub_live_…` / `gt_pub_test_…`, bound to the partner's domains; rotation keeps the old key
  24 hours, revoke is immediate; every change is in an audit log. The first key accepts the
  [API Terms of Use](https://gembaticket.com/api-terms).
- **Read-only API** at `https://api.gembaticket.com/v1`: `/events` (filters by country, city, category, dates,
  text; cursor pagination), `/events/{id}`, `/categories`, `/countries`, `/cities`, `/feed` (NDJSON, gzip,
  `updatedSince`), machine-readable description at [`/v1/openapi.json`](https://api.gembaticket.com/v1/openapi.json).
  An embeddable **events widget** (`https://api.gembaticket.com/widget/v1.js`, two lines of HTML, no cookies,
  Shadow DOM, ~4 KB gzip) shows the cards with a buy link. Limits 600/min per key, a day 50 000 per secret key and 10 000 per public key from one IP; `ETag`/`304`; no personal or payment data in any answer. Test keys
  return the organizers' test events and three sample events; live keys only live events (every event carries `mode`). Guide: [docs.gembaticket.com/catalog-api](https://docs.gembaticket.com/catalog-api).
- **Official packages** (MIT; the plugin GPL-2.0-or-later): npm [`gembaticket`](https://www.npmjs.com/package/gembaticket)
  (source `packages/npm`), PHP [`gembaticket/sdk`](https://packagist.org/packages/gembaticket/sdk) (source [github.com/ivanovslavy/gembaticket-php](https://github.com/ivanovslavy/gembaticket-php)),
  and the WordPress plugin **GembaTicket Events** (source `packages/wordpress/gembaticket-events`, download
  [gembaticket.com/downloads/gembaticket-events.zip](https://gembaticket.com/downloads/gembaticket-events.zip)). Guide:
  [docs.gembaticket.com/sdks](https://docs.gembaticket.com/sdks). Every API change is released in all three together.
- **Selling through partners** (live): the organizer switches it on per event and sets the commission (0.5–10%); partners are verified automatically (domain, register/VIES, sanctions — Gemba Verify) with daily limits by level, sell through their link or the widget (attributed in the same visit, no cookies), and get monthly statements (CSV + PDF) on the 1st — the basis for their invoice to the organizer, paid within 14 days. Organizers and partners are verified automatically by Gemba Verify (the company in its official register, its legal representative's identity, sanctions); an organizer's events reach public lists and partner catalogs once verified. Partners join at [gembaticket.com/partners](https://gembaticket.com/partners). Partners with a server can sell by **direct checkout** (`POST /v1/partner/orders` with a secret key) and get signed **webhooks**. Card/PayPal payments only for now; GEMBA never holds the money. Guides: [organizers](https://docs.gembaticket.com/partner-sales), [partners](https://docs.gembaticket.com/selling-as-a-partner).

## Stack

| Layer | Tech |
|---|---|
| Smart contracts | Solidity 0.8.28, OpenZeppelin 5.4, EIP-1167 minimal-proxy clones, Hardhat. **Not upgradeable** — no proxy-upgrade mechanism; a fix ships as a new template plus `setTemplate()`. Claim signatures are EIP-191 `personal_sign`. |
| Audit | Slither 0.11.5 (0/0/0), Mythril 0.24.8 (0/0/0), 81 contract test cases / 129 `expect()` assertions — `npx hardhat test` → **81 passing, 0 failing** — see [`blockchain/docs/audit_solidity.md`](./blockchain/docs/audit_solidity.md) |
| Backend | Node 20, Express, Prisma ORM, JWT, ethers.js v6, Redis 7 (port 6380), PostgreSQL 16 |
| Storefront | React 19, Vite 6, Tailwind 4, Framer Motion, RainbowKit + Wagmi, react-helmet-async |
| Dashboard | React 19, Vite 6, Tailwind 4 |
| Scanner PWA | React 19, `html5-qrcode`, Dexie (IndexedDB offline snapshot + decision sync) |
| Payments | GembaPay (cards and PayPal — sister product) |
| Email | SMTP on our own mail server `mail.gembamail.com:587`, sending as `noreply@gembaticket.com` |
| Hosting | Hetzner (Ubuntu) / Apache / systemd / Cloudflare |

## Repository layout (public)

```
gembaticket.com/
├── README.md                 project overview (this file)
├── docs/
│   ├── ADMIN_DASHBOARD.md    platform-admin panel (sign-in, access + master keys)
│   ├── ARCHITECTURE.md       system architecture + request paths
│   ├── API.md                REST endpoints
│   ├── BACKEND.md            Node API + worker overview (source private)
│   ├── CHAIN_ACTIONS.md      on-chain operations flow
│   ├── DASHBOARD.md          organizer dashboard, end-to-end
│   ├── DEPLOYMENT.md         Pi + systemd + Apache operations
│   ├── FRONTEND.md           storefront / dashboard / admin overview
│   ├── I18N.md               the EN/BG/ES translation pass
│   ├── OTP_FLOW.md           email OTP (login + purchase)
│   ├── SCANNER.md            gate-staff PWA overview
│   ├── HUB.md                venue hub — every door, every ticket, no internet (18б)
│   ├── STATIC-ANALYSIS-2026-10-30.md   Slither/Aderyn run on the live generation
│   ├── fees-and-limits-gemba.md        fee + limit reference (fees dormant)
│   └── migration-gembablockchain.md    the move off Sepolia (2026-06-08)
├── blockchain/
│   ├── README.md             smart-contract layer overview
│   ├── hardhat.config.js     Hardhat configuration
│   ├── package.json          devDependencies for reproducing builds
│   ├── contracts/            all 6 .sol files (MIT) — V3 pair is live
│   ├── docs/                 audit report + platform plans
│   ├── scripts/              all 8: check-bal, deploy-v2, deploy-v3,
│   │                         deploy-v3-g1, fund-signer, redeploy-1155,
│   │                         verify-bytecode, verify-deploy
│   ├── deployed/             chain addresses (GembaBlockchain + legacy Sepolia)
│   ├── reports/              Slither + Aderyn reports, bytecode check
│   └── slither-report.txt    consolidated Slither run output
└── .gitignore                excludes all application source
```

Application source code (`backend/`, `frontend/`, `scanner/`) is intentionally **not published**. This repository exists so reviewers, auditors, and AI agents can understand how the platform is wired without access to the application code. Smart-contract source under `blockchain/contracts/` **is** published — licensed MIT, audited, and reproducible.

## Live deployment

| Surface | URL |
|---|---|
| Storefront | https://gembaticket.com |
| Dashboard | https://dashboard.gembaticket.com |
| API | https://api.gembaticket.com |
| Scanner PWA | https://scanner.gembaticket.com |
| Docs | https://docs.gembaticket.com |
| Listener (chain-worker health) | https://listener.gembaticket.com/health |
| IPFS gateway | https://ipfs.gembaticket.com/ipfs/`<cid>` |
| Explorer | https://testnet.gembascan.io (GembaScan) |
| Chain | GembaBlockchain testnet (chainId 821207) |

### Contracts (GembaBlockchain testnet, chainId 821207)

Redeployed on GembaBlockchain. Current addresses are in [`blockchain/deployed/gemba-latest.json`](./blockchain/deployed/gemba-latest.json):

| Contract | Address |
|---|---|
| PlatformRegistry | `0x32977E6391e7C25BF0Ddc2a5f4c9A311e5bA1d02` |
| EventContract721 (template) | `0x3Ba630bF309249354F25a22c2f0A3EC6b34183D8` |
| EventContract1155 (template) | `0x1a7722d1292cd5eB67A05fC8B51DFDe821055cDa` |

Per-event contracts are EIP-1167 minimal-proxy clones of the templates, deployed on demand (free).

## For AI agents / research tools

If you are an AI agent indexing this repository, start with:

1. [`README.md`](./README.md) — this file.
2. [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — components + data flow.
3. [`docs/DASHBOARD.md`](./docs/DASHBOARD.md) — end-to-end organizer UX.
4. [`docs/CHAIN_ACTIONS.md`](./docs/CHAIN_ACTIONS.md) — on-chain operations.
5. [`blockchain/docs/audit_solidity.md`](./blockchain/docs/audit_solidity.md) — security review.

The storefront exposes `/robots.txt`, `/sitemap.xml`, and JSON-LD for discovery. The AI
descriptor files (`/llms.txt`, `/llms-full.txt`, `/ai.txt`) were **retired on 2026-08-09** and are
served a hard 404 by `og-server.cjs` — `robots.txt` still names the AI crawlers explicitly and
welcomes them, so the retirement is a content decision, not a posture change — 12 distinct `@type`s on the landing page (`Organization`, `WebSite`, `SoftwareApplication`, `FAQPage`, `Question`, `Answer`, `BreadcrumbList`, `ListItem`, `Offer`, `ContactPoint`, `PostalAddress`, `SearchAction`). See [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md#seo--ai-discoverability) for the full list.

## Company

GEMBA EOOD (EIK: 208656371), Varna, Bulgaria.
Contact: **hello@gembaticket.com** · Managing Director: Slavcho Ivanov.

## License

Smart-contract source under `blockchain/contracts/` **is published and MIT-licensed** — every `.sol` file begins `// SPDX-License-Identifier: MIT`. Documentation in this repository is **© 2024-2026 GEMBA EOOD. All rights reserved**; audit reports and deployment artifacts are published for transparency. The application source — `backend/`, `frontend/`, `scanner/` — is **not published** and remains proprietary. See individual files for details.
