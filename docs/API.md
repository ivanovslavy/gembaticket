# API Reference

Base URL (prod): `https://api.gembaticket.com`
Base URL (dev): `http://localhost:3100`

Auth: `Authorization: Bearer <JWT>` unless noted "public". Scanner endpoints accept either a scanner-JWT or the plain `X-Scanner-Key: <apiKey>` header.

**Test / live mode (16.12.2026, Stripe model).** Every event is `mode: "test"` or `"live"` for good. The dashboards send the mode on screen as `X-GT-Mode: test|live` (anything else = live): `/api/dashboard/stats`, `/events`, event creation (needs the GembaPay key of that mode), the partner's listings and sales follow it. Test events are never in public lists, the sitemap, JSON-LD or the live catalog; they open by their link (`mode` in `GET /api/events/:id`). The payment of an order is checked with the key of the event's mode, and GembaPay's `isTestMode` must match the event's mode, otherwise the payment is ignored.

Response convention: `200 OK { … }` on success, `4xx { error: string }` on client error, `5xx { error: string }` on server error. `429` on rate limits.

Times: every date/time an organizer sends (event date, ticket-type sale and entry windows, discount-code validity) may be the venue's **wall-clock** (`"2026-12-01T18:00"`), read in the event's IANA time zone (`Event.timezone`); an ISO string with an offset is taken as-is. Instants are stored in UTC.

*Reference re-checked against the route files on 2026-10-21.*

---

## Auth (`/api/auth`)

| Method | Path | Body | Auth | Notes |
|---|---|---|---|---|
| POST | `/register` | `{ email, password, name, company?, wallet?, turnstileToken? }` | public | Validates + emails OTP. Returns `{ otpRequired: true, email }`. No DB row written yet. |
| POST | `/register-verify-otp` | `{ email, password, name, company?, wallet?, phone?, code }` | public | Verifies OTP, creates organizer with `verified=true`, returns `{ token, organizer }`. |
| POST | `/login` | `{ email, password, turnstileToken? }` | public | Returns `{ token, organizer }`, `{ otpRequired: true }` (email code) or `{ totpRequired: true }` (authenticator app). |
| POST | `/login-verify-otp` | `{ email, password, code }` | public | Returns `{ token, organizer }`. |
| POST | `/login-verify-totp` | `{ email, password, code }` | public | Returns `{ token, organizer }`. |
| POST | `/purchase-otp/send` | `{ email, eventId, ticketTypeId, quantity }` | public | Sends 6-digit code with event context (name, venue, date, type, qty). |
| POST | `/purchase-otp/verify` | `{ email, code }` | public | Returns opaque `{ token }` (15-min TTL, not a JWT). |
| GET  | `/nonce` · POST `/wallet-login` | — | public | Sign-in with a wallet (SIWE). |
| GET  | `/me` | — | JWT | Current account incl. the derived `twoFactorMethod` (`email` / `totp` / `none`). |
| POST | `/logout` | — | JWT | Revokes the token (denylist). |
| PUT  | `/profile` · POST `/link-wallet` · `/unlink-wallet` · `/link-email` | — | JWT | Profile and identity links. |
| POST | `/2fa/method` · `/2fa/totp/setup` · `/2fa/totp/enable` · `/otp-login-pref` | — | JWT | Login second factor. |

## Events (`/api/events`)

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET  | `/` | public | `?status=` `ACTIVE` (default — upcoming), `ENDED` (past) or `CANCELED`. The same list signed in or not (until 2026-10-22 a signed-in user got every event of every organizer); drafts and unpaid deploys are never listed. |
| GET  | `/:id` | public | Detail, ticket types with sale gates, stats, `endsAt` (when the event ends on its own), `hasDiscountCodes`. The organizer additionally gets `refunds` (refund progress after a cancel). |
| POST | `/` | JWT | Create event (multipart, optional poster). Wall-clock times + `timezone`. `endDate` (venue time, after `eventDate`; the dashboard always sends it): no ticket entry window may end after it (`400`), a type without an end is valid until it. Without `endDate` the end is computed from the windows. Requires a connected GembaPay account. |
| POST | `/:id/deploy` | JWT | Deploys the event contract. Free while fees are off (`FEES_ENABLED=false`): returns `{ free: true, deploying: true }`. Deploys are queued one at a time. |
| POST | `/:id/edit/request-otp` | JWT | Starts the 2FA confirmation for a date/venue change. |
| PATCH | `/:id` | JWT | `{ eventDate, endDate?, timezone?, venue, code }` (an end earlier than a ticket window is refused — shorten the window first) — 2FA-confirmed date/time/venue change; `eventDate` is venue wall-clock in `timezone` (default: the event's zone). |
| POST | `/:id/share-promo` · `/:id/promo-type` | JWT | Send free promo tickets / add promo supply. |
| GET · POST · DELETE | `/:id/ownership` · `/:id/ownership/request` | JWT | Contract ownership: who owns it (the platform's cold key by default); ask for it to go to your linked wallet `{ code }` (2FA from `/:id/edit/request-otp`), or withdraw the request. |

## Tickets (`/api/tickets`)

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/buy` | JWT optional | `{ eventId, ticketTypeId, quantity, buyerEmail?, otpToken?, discountCode? }`. `otpToken` required iff no JWT. **`quantity` is clamped server-side to `1…10`** — a larger value is silently reduced to 10 rather than rejected, so echo `ticketIds.length` back to the user instead of assuming the requested quantity. A discount code is checked inside the purchase transaction; a code can never bring the unit price below **0.50 in the ticket type's own currency**. Returns `{ ticketIds, paymentUrl, total, currency, discount }`. |
| POST | `/discount/check` | public (20/min per IP) | `{ eventId, ticketTypeId, quantity, code }` → price preview `{ valid, unitPrice, unitDiscount, total, totalBefore }` or `400 { valid: false, error }`. |
| GET  | `/:id` · `/by-token/:token` | public | Ticket view (rotating QR). `event` carries `status`, `endsAt`, `ended`, `canceled`. **After the end** (2026-11-03) by-token hands out no seed and no image: `offline = { closed: true, reason, endsAt }`, and binds no phone; before it, `offline.endsAt` travels with the seed so an offline phone stops by itself. `POST /by-token/:token/use-here` after the end → `409 event-ended`. |
| GET  | `/my` | JWT | Current user's tickets. |
| GET  | `/event/:eventId` | JWT + organizer role | Organizer view — tickets for their event. |

## Dashboard (`/api/dashboard`, JWT, own events only)

| Method | Path | Notes |
|---|---|---|
| GET  | `/stats` · `/events` · `/events/:id` | Overview, organizer's events, one event with stats (revenue = price actually paid). |
| PUT  | `/events/:id` | Name / description / image (date and venue go through the 2FA route above). |
| GET  | `/events/:id/tickets` | Paginated tickets (`?limit`, `?status`, `?search`), incl. `pricePaid` and the discount code. |
| GET  | `/events/:id/tickets.csv` | **CSV export** of every ticket: type, zone, buyer, list price, code, discount, paid, NFT claim, purchase / scan / cancel / refund times (venue zone), refund status. UTF-8 with BOM. |
| GET / POST | `/events/:id/discount-codes` | List / create a **discount code** `{ code, kind: "percent"\|"fixed", value, ticketTypeIds?, maxUses?, validFrom?, validUntil? }` (percent 1–99; the price may not fall below 0.50). |
| PATCH / DELETE | `/discount-codes/:id` | Switch on/off, change limits; delete only an unused code. |
| POST | `/events/:id/cancel/request-otp` · `/events/:id/cancel` | **Cancel the event** `{ refundMode: "auto"\|"manual", reason?, code }` (2FA). Voids every ticket, e-mails buyers, marks the contract canceled; `auto` refunds every paid order through the organizer's GembaPay key (needs `refunds:write`). |
| POST | `/events/:id/refunds/retry` | Retry failed automatic refunds. |
| POST | `/refunds/request-otp` · `/tickets/:id/refund` | **Refund one ticket** `{ code }` (2FA) — the price paid, from the organizer's GembaPay account; the buyer is e-mailed, the gate refuses the ticket. |
| POST | `/events/:id/refunds/refund-all` | `{ code }` (2FA) — a canceled event with manual refunds: refund every buyer now. |
| PATCH | `/ticket-types/:id/schedule` | Sale window, unlock rules, sort order, entry window (venue wall-clock). |
| GET / PUT | `/payment-connection` | The organizer's GembaPay API keys — a `gembapay_test_…` and a `gembapay_live_…` key, each in its own slot (the mode is read from the key) — and ONE webhook secret (stored encrypted). Replacing a saved key or the secret needs the second factor (403 otherwise). |
| GET / POST | `/test-data` · `/test-data/delete` | Test / live mode: what *Delete test data* would remove; `{ confirm: "DELETE" }` removes every TEST event of the organizer with its tickets, scans, codes, scanners and partner listings (never a live event). |
| GET / POST / PUT | `/notifications`, `/notifications/read`, `/notifications/prefs` | In-app notifications (incl. `event_canceled`, `event_ended`, `refund_failed`). |

## Dashboard — zones, scanners, chain actions

| Method | Path | Notes |
|---|---|---|
| GET / POST | `/api/dashboard/events/:eventId/zones` | List / create `{ name, color?, level }`. |
| PUT / DELETE | `/api/dashboard/zones/:id` | Update / remove. |
| GET / POST | `/api/dashboard/scanners` | Organizer's scanners / create `{ eventId?, label, zones?, activeUntil?, isHub? }` — plain key returned **once**. `isHub: true` = a **venue hub** (18б, see `HUB.md`): needs `eventId`, zones ignored. The list carries `isHub` and `hubUrl`. |

> **Roles (т.22б, 2026-10-31).** `Organizer.role` is `buyer | organizer | admin` and defaults to
> **buyer**. Every `/api/dashboard/*` route and every authenticated write on an event requires the
> organizer (or admin) role; a buyer account gets `403 { code: "organizer-required" }`. Registration
> produces an organizer only when the request declares `intent: "organizer"` (the dashboard's signup
> form does); the storefront's does not. `POST /api/auth/become-organizer { confirm: true }` is the one
> deliberate way a buyer account becomes an organizer account, and it returns a fresh token because the
> role is a JWT claim. See `DASHBOARD.md` §1.
| POST | `/api/dashboard/scanners/:id/reveal` | Re-reveal the key from its AES-GCM copy; audit-logged. |
| POST | `/api/dashboard/scanners/:id/pair` | One-time **pairing QR** `{ url, qrDataUrl, expiresAt }` — 10 minutes, single use, the token is in the URL fragment; the key is never shown. |
| GET | `/api/dashboard/scanners/:id/logs` | Scan log. |
| PATCH | `/api/dashboard/scanners/:id/validity` | `{ activeUntil: ISO date \| null }` — change until when the scanner works (the key stays). Past or invalid dates → `400`; audit-logged. |
| DELETE | `/api/dashboard/scanners/:id` | Revoke. |
| GET | `/api/dashboard/events/:eventId/actions` | Last 100 chain actions. |
| POST | `/api/dashboard/events/:eventId/actions/estimate` · `/actions` | `{ fn, args }` — on-chain changes (supply, ticket types, sale toggle, operator). Free while fees are off. |
| GET / POST | `/api/dashboard/actions/:id` · `/actions/:id/retry` | Status / free retry of a reverted or refunded action. |

## Scanner (`/api/scanner`)

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/auth` | scanner-key | Exchange `{ apiKey }` for a 2-hour scanner-JWT + a **refresh token** + scanner/event context. |
| POST | `/pair` | public | `{ pairToken }` — redeem the pairing QR once → same answer as `/auth`. |
| POST | `/refresh` | public | `{ refreshToken }` → a new 2-hour JWT for that device session (until 2026-10-22 the gate signed itself out after 2 hours). |
| POST | `/logout` | scanner | Ends this device's session. Revoking the scanner ends all of its sessions. |
| GET  | `/me` | scanner | Current scanner + event + zones. |
| POST | `/scan` | scanner | `{ payload }` — read-only check of the rotating QR. `403 { valid: false, reason }` for a wrong event/zone, outside the entry window, a canceled or ended event, or a canceled / refunded / unpaid ticket. "Ended" is the end rule itself (`utils/eventEnd.js`): refused from the end second on, even before the lifecycle tick flips the status. |
| POST | `/activate` | scanner | Admit + burn (same checks). `409` on a second activation. `423 { heldBy }` when another gate holds the ticket's offline right and cannot be reached (a reachable one is asked and the call waits ≤ 6 s). The on-chain `activateTicket` follows asynchronously (chain worker) for claimed NFTs. |
| POST | `/activate-manual` | scanner | Admit by ticket id when the QR cannot be read (same `423` rule). |
| GET  | `/snapshot` | scanner | Offline mode: active events + valid tickets, ETag'd. Send `X-Offline-Protocol: 2`: a ticket's QR seed comes only to the scanner holding its **offline entry right** (`own`), others carry `holder` (the gate that holds it); `leaseSeq` = the scanner's release counter. Without the header: no seeds. Only events whose entry is still open (ACTIVE and not past the end — for every kind of scanner, event-bound ones included); each carries `endsAt` — offline engines refuse once `now + clockSlackS ≥ endsAt`. `hub: { url, label } \| null` = the event's venue hub. |
| POST | `/offline/heartbeat` | scanner | `{ released: [ticketId], since }` → `{ seq, release: [ticketId], stale, used: [{ id, activatedAt }], serverTime }` — every 3 s while online: acknowledge dropped rights, get the ones to drop, `stale` = refetch the snapshot, `used` = tickets this scanner holds that were used since `since` (send back `serverTime` next time) — mark them used locally. |
| POST | `/sync` | scanner | Replay offline door decisions (idempotent per `clientId`; `conflict` = another scanner admitted it first, or `reason: "event_ended"` = decided after the event's end — refused, logged `conflict_after_end`; a decision from before the end synced later is applied). A venue hub adds `door` (the door scanner's id): the scan log names that door, `via hub "<label>"`. |
| GET  | `/hub/doors` | hub | Venue hub only: the event's door scanners (bcrypt key hash, zones, revoked/expiry, bound device) and live sessions (sha256 of the refresh token) — so doors can sign in at the hub with no internet. ETag'd. |
| POST | `/hub/register` | hub | `{ url }` — where the hub is reachable on the venue LAN (`https://*.gembaticket.com` only); advertised to the event's doors in their snapshot. |

## Platform admin (`/api/admin`)

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET · POST | `/auth/nonce` · `/auth/verify` | public | Wallet sign-in (signature). |
| POST | `/auth/login` | public | `{ email, password }` → `{ token, admin }` or `{ requires2fa, method: "email"\|"totp", challengeToken }`. |
| POST | `/auth/login/2fa` | public | `{ challengeToken, code }` — the e-mail code, the app code or a backup code. Single-use challenge, 10 min, 5 tries. |
| POST | `/auth/logout` | admin | Revokes the token. |
| GET  | `/me` · `/account` | admin | Session / own account (e-mail, wallet, password set, 2FA method, backup codes left). |
| POST | `/account/password` | admin | `{ currentPassword?, newPassword }` (min 12). |
| POST | `/account/email/start` · `/account/email/confirm` | admin | Code to the NEW address → confirm. |
| GET · POST | `/account/wallet/nonce` · `/account/wallet` | admin | The NEW wallet signs the server-built message → new session; old wallet out. |
| POST | `/account/2fa/totp/setup` · `/totp/enable` · `/email/enable` · `/disable` · `/backup-codes` | admin | Two-factor (off by default). |

| GET · POST | `/ownership-requests` · `/ownership-requests/:id/confirm` `{ txHash }` · `/:id/reject` | admin | Ownership requests; *confirm* only succeeds once the chain shows the new owner (the admin signs `transferOwnership` with the cold wallet in the panel). |

The rest of `/api/admin` (monitoring, organizers, events, chain jobs, admins, master scanners) is internal to the admin panel.

## Claim (`/api/claim`)

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/relay` | JWT | `{ ticketId, walletAddress, ownershipSignature, claimCode }` — gasless NFT claim: the holder signs a free message, the platform relayer mints (`claimTicketFor`). Refused for canceled / refunded tickets and canceled events. |
| GET  | `/status/:ticketId` | public | `{ nftClaimed, claimedWallet, tokenId, claimedAt, contractAddress }`. |

The original client-pays `/sign` + `/confirm` routes are disabled (kept in the code).

## Webhooks (`/webhooks`)

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/gembapay` | HMAC-SHA256 header | `payment.completed` dispatched by orderId prefix: `deploy-*`, `ticket-*`, `action-*`. `payment.refunded` for `ticket-*`: a full refund marks the order's tickets REFUNDED; a single-ticket refund is matched by its refund id. A ticket order paid after its event was canceled is queued for refund. Signed with the organizer's webhook secret (ticket orders) or the platform secret. |

## Health

| Method | Path | Notes |
|---|---|---|
| GET  | `/health` | API health (DB + Redis) + chain-worker queue counts. |

## Categories and places (partner-API plan 1.2, 2026-12-07)

| Method | Path | Notes |
|---|---|---|
| GET | `/categories?locale=en\|bg\|es` | The category tree (Ticketmaster classifications): group → genre → sub-genre, names in that language. No internal ids; the "Undefined" group is never listed. |
| GET | `/places` | Countries and cities that have upcoming events (what the storefront filter offers). |
| GET | `/cities?country=BG&q=va` | Cities already used in that country (≤ 20) — the dashboard's suggestions. `country` must be one of the 249 ISO codes. |

The public list `GET /events` also takes `segment`, `genre`, `country`, `city` (slug), `from`, `to` (YYYY-MM-DD, whole days in Europe/Sofia); malformed values are ignored. Upcoming events are sorted by their date (nearest first), past and canceled ones most recent first.

Creating an event (`POST /events`) needs `segmentKey` + `genreKey` (optional `subGenreKey`, each a child of the previous) and a
structured address: `countryCode` (ISO, 249 codes), `city`, optional `postalCode`, `addressLine`; `venue` stays the
name of the place. They change after creation only through the 2FA edit (`PATCH /events/:id`), never through the
dashboard's plain update. Event responses carry `segment` / `genre` / `subGenre` as `{ key, nameEn, nameBg, nameEs }`.

## Rate limits

| Group | Limit |
|---|---|
| Auth / OTP endpoints | 10/min per IP (fail-closed) + 30s resend cooldown per email |
| Public reads (`/api/events`, `/api/tickets`) | 120/min per IP |
| Discount-code check | 20/min per IP (fail-closed) |
| Deploy and chain actions | 5/min, 50/h, 200/day per IP and per organizer |
| Scanner | 120/min **per scanner device** (2026-10-21 — was per IP, which every door behind one venue NAT shared), heartbeat 60/min per device, 600/min per IP in front of auth; `/auth` 10/min |
| Admin e-mail login | 10 / 15 min per IP + 10 failures per e-mail → 15 min lock; 2FA codes 15 / 15 min; account changes 15 / 15 min; codes to a new e-mail 5 / h (all fail closed) |
| Webhooks | 100/min |

**List size (07.12.2026, partner-API plan phase 0):** every list that takes `?limit` / `?page` caps `limit` at **100** (scanner logs: 500). A non-numeric, zero or negative `limit` falls back to the list's default (20 for events, 50 for tickets); `page` is at least 1. The answer's shape is unchanged.

## Organizer API — `/v1/organizer` (16.12.2026)

Server-only (a request with `Origin` → 403 `secret_key_in_browser`). Key `Authorization: Bearer gt_org_<mode>_…` (ApiKey kind `org`,
hash only, optional IP list; created / rotated in the dashboard with the second factor). The key's mode is the world: ids of another
organizer or the other mode → 404. Live keys need `listingApprovedAt`. The handlers are the dashboard's (`routes/v1Organizer.js`,
called as the organizer with `X-GT-Mode` = key mode); errors are reshaped to `{ error: { code, message } }`.

| Method | Path | |
|---|---|---|
| GET | `/stats`, `/events`, `/events/:id`, `/events/:id/tickets`, `/events/:id/partner-terms`, `/events/:id/partner-sales`, `/events/:id/discount-codes`, `/tickets/:id/refund-info` | reading |
| POST | `/events` (JSON or multipart with `poster`) · `/events/:id/deploy` (limit live 2/min, 10/h, 30/24 h; test ×5) · `/events/:id/discount-codes` · `/events/:id/refunds/retry` | |
| PATCH / PUT / DELETE | `/events/:id`, `/events/:id/people`, `/events/:id/toggle-sales`, `/events/:id/partner-terms`, `/discount-codes/:id` | |
| **signed** | `PATCH /events/:id/details` · `PATCH /ticket-types/:id/schedule` (windows) · `POST /events/:id/cancel` · `POST /tickets/:id/refund` · `POST /events/:id/refunds/refund-all` | per-day limits, audit `org_api.*`, e-mail |

Confirmation signature (`services/orgApiConfirm.js`): headers `X-GT-Timestamp` (≤ 5 min), `X-GT-Nonce` (once, Redis, fail closed),
`X-GT-Signature` = base64 Ed25519 over `GT-CONFIRM-1\n<METHOD>\n<originalUrl>\n<sha256 hex of rawBody>\n<ts>\n<nonce>`. The public key
(`Organizer.apiConfirmKey`) is set from the dashboard (`PUT /api/dashboard/org-api/confirm-key`, second factor); the pair is generated in
the browser (Web Crypto). After a verified signature the router sets `req.apiConfirmed`, which the dashboard handlers accept instead of
the 2FA code. Dashboard: `GET /api/dashboard/org-api`, `POST …/request-code`, `POST …/keys`, `POST …/keys/:id/rotate`, `DELETE …/keys/:id`.
Limits in `.env`: `ORG_API_*` (read/write per minute and day, deploys, dangerous actions per day, `ORG_API_TEST_FACTOR`,
`ORG_API_LIMIT_FACTORS` = JSON { organizerId: factor } for a higher limit set by the admin).

### Webhooks to the organizer's system (16.12.2026)
`services/orgWebhooks.js` · tables `OrganizerWebhook` (≤ 2 per organizer and mode, chosen `events[]`, secret encrypted) and
`OrganizerWebhookDelivery` (30 days). Dashboard: `GET/POST /api/dashboard/org-api/webhooks`, `PATCH/DELETE …/webhooks/:id`
(new address / changed address / `…/rotate` need the second factor), `POST …/webhooks/:id/test`, `GET …/webhooks/:id/deliveries`,
`POST …/deliveries/:id/resend`. Events: `order.paid` (buyer e-mail only), `ticket.refunded` (outbox `Ticket.orgRefundNotifiedAt`),
`refund.failed`, `payment.problem`, `event.deployed`, `event.deploy_failed`, `event.sold_out`, `event.ended`, `event.canceled`,
`ticket.checked_in`, `partner.statement.issued` — most come from `notificationService.notify()` (independent of the in-app prefs).
Delivery: POST `{ id: evt_…, event, mode, createdAt, data }`, `X-GembaTicket-Signature: t=…,v1=HMAC-SHA256(secret, t.body)`, pinned
public IP, no redirects, 10 s / 15 s, ≤ 64 KB; 3 immediate attempts (2 s, 4 s), then hourly until 72 h → `exhausted`; e-mail at the
first failure and every 24 h; an endpoint failing for 72 h is switched off. Tick every 10 s in the API (lease per row). Env:
`ORG_WEBHOOK_RETRY_INTERVAL_SEC`, `ORG_WEBHOOK_WINDOW_SEC`, `ORG_WEBHOOK_REMINDER_SEC`, `ORG_WEBHOOK_KEEP_DAYS`.

### Security audit 5 (16.12.2026) — API-visible changes
- `POST /api/auth/2fa/request-code` — e-mails the code (purpose `2fa_change`) that changing two-factor sign-in now needs besides the
  password when the method is e-mail (`emailCode` in `/2fa/totp/setup`, `/2fa/method`, `/otp-login-pref`); refusals are 403.
- `PUT /api/dashboard/payment-connection`: once any key or the secret exists, every change needs the second factor (checked first).
- Organizer API: keys, the confirmation key and webhooks need two-factor sign-in; one confirmation key per mode (`X-GT-Mode` when it
  is set); password reset / change and `POST /api/auth/logout-all` revoke org keys, clear both confirmation keys, switch webhooks off.
- GembaPay `dispute.created` / `dispute.closed` → `Ticket.disputedAt` (refused at the door until won) + `payment.problem` webhook.
- Public `GET /api/events[/:id]` returns an allow-list of public fields (no organizer e-mail / wallet).
- Catalog test keys: samples + the key owner's test events + test events with partner sales on.

