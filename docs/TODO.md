# GembaTicket — open items (to-do)

## Left as is by owner decision (2026-12-07)
- **Public API exposes organizer data:** `GET /api/events` and `/api/events/:id` return organizerEmail, organizerWallet,
  organizerId, paymentId, paymentHash, ownershipRequestWallet, deployRefundError (backend eventController.js ~:444-462,
  findMany with include and no select). Owner: leave for now. Fix when decided: return only the fields the public
  storefront uses; organizer-only endpoints keep their data. Must be done before a buyer reviews the system.
- **GembaPay webhook uses the legacy signature only:** backend/src/middleware/webhookVerify.js:32 reads
  `x-gembapay-signature` — no `X-GembaPay-Signature-V2` (timestamp, replay window) and no testMode check. GembaPay
  always sends V2, so switching is safe. A code change needs the owner's explicit yes.
- **GembaPay error codes:** `daily_limit_reached`, `monthly_limit_reached` and `merchant_suspended` are not mapped to
  clear messages for organizers and buyers (generic failure today).

## Done
- 2026-12-07: Terms (EN/BG/ES), the dashboard hint and README describe GembaPay verification and the Limited caps.
