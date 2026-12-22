# gembaticket

The GembaTicket Catalog API for JavaScript — Node.js 20.19+ (or 22.12+), Deno, Bun and browsers. No dependencies.

```js
import { GembaTicket } from "gembaticket";

const gt = new GembaTicket({ key: "gt_pub_live_…", lang: "bg" });

const page = await gt.events.list({ country: "BG", city: "varna", segment: "music", limit: 12 });
for (const e of page.data) console.log(e.name, e.startsAt, e.priceRange, e.buyUrl);

for await (const e of gt.events.iterate({ from: "2027-03-01", to: "2027-03-31" })) { /* every page */ }

const one = await gt.events.get("6f1c…");          // null when it is not in the catalog
const tree = await gt.categories();                 // group → genre → sub-genre
const places = await gt.cities("BG");
const all = await gt.feed();                        // every active event; gt.feed({ updatedSince }) for changes
```

- **Organizer API (1.5.0):** manage your own events from your server with an organizer key (dashboard → Settings → API):

  ```js
  import { GembaTicketOrganizer } from "gembaticket";
  const org = new GembaTicketOrganizer({ key: process.env.GT_ORG_KEY, confirmKey: fs.readFileSync("gembaticket-confirmation-key.pem", "utf8") });
  const ev = await org.events.create({ name: "Jazz Night", eventType: 1, maxSupply: 300, description: "…", venue: "…", eventDate: "2027-03-01T20:00", timezone: "Europe/Sofia", /* category, place, ticketTypes … */ });
  await org.events.deploy(ev.id);
  await org.events.cancel(ev.id, { refundMode: "auto" }); // signed with confirmKey
  ```
  A test key works only with test events, a live key only with live ones. Guide: https://docs.gembaticket.com/organizer-api
- **Keys:** create a free public key in the dashboard (*Partner & API keys*) and allow your domains. Test keys
  (`gt_pub_test_…`) return the organizers' **test events** (bought with test payments, never listed nor indexed) and
  three sample events; live keys return only live events. Every event carries `mode` (`"test"` | `"live"`). The domain list applies to browsers; calls from your server carry no
  `Origin` and are limited per key and IP (10 000 a day per public key from one IP).
- **Caching:** unchanged answers are served from memory by `ETag` (a `304`); at most 200 answers / ~4 MB, cursor pages
  and partner data are never kept, and every call returns a fresh copy. `cache: false` turns it off.
- **Errors:** always `GembaTicketError` with `status`, `code` (`invalid_key`, `origin_not_allowed`, `rate_limited`,
  `bad_request`, … or `network_error`, `timeout`, `invalid_response`, `http_error`) and `retryAfter` (seconds).
  `gt.rateLimit` holds the last `X-RateLimit-*` values. `events.get()` / `orders.get()` return `null` only for the
  API's own `not_found`; a wrong `baseUrl` or path throws.
- **Timeout:** `timeoutMs` (default 15 000) covers the whole request, body included.
- **Safety:** `baseUrl` must be `https://` (`http://` only for localhost); a secret key (`gt_sec_…`) is refused in a
  browser; the key is kept in a private field, so `console.log(gt)` / `JSON.stringify(gt)` show only its kind.
- **Partners (secret key, server only):** `gt.orders.create({ eventId, ticketTypeId, quantity, buyerEmail, returnUrl })` → `{ orderId, paymentUrl }`; `gt.orders.get(orderId)`; `gt.statements()`.
- **Webhooks:** `await verifyWebhook(rawBody, req.headers["x-gembaticket-signature"], process.env.GT_WEBHOOK_SECRET)`
  — Web Crypto, so it also works in Deno, Bun and edge runtimes. It throws when the secret is empty (a missing
  environment variable must not let anyone sign). Deliveries may repeat: keep the `X-GembaTicket-Delivery` id (the
  body's `id`) and ignore one you have already handled.
- **Runtime:** Node.js 20.19+ / 22.12+ (`engines`), for `import` and `require("gembaticket")` alike.

Docs: https://docs.gembaticket.com/catalog-api · OpenAPI: https://api.gembaticket.com/v1/openapi.json ·
Terms: https://gembaticket.com/api-terms · License: MIT

## Changelog

- **1.5.2** — the publisher's Latin name is GEMBA LTD (Bulgarian Trade Register, 03.12.2026; same company, UIC 208656371): package author and LICENSE. No code change.
- **1.5.1** — security audit 5: the Organizer client never follows a redirect (a signed request is never re-sent elsewhere);
  the Organizer API's confirmation key is now one per mode (test / live) — generate one for each in the dashboard.
- **1.5.0** — the **Organizer API**: `GembaTicketOrganizer` manages your own events from your server (create, edit, deploy,
  tickets, discount codes, partner terms, statistics); dangerous actions (cancel, refunds, date / venue, sale and entry windows)
  are signed with your Ed25519 confirmation key (`confirmKey`, the PEM from the dashboard), which never leaves your server.
- **1.4.0** — test / live mode: every event carries `mode` (`"test"` | `"live"`); a test key now also returns the
  organizers' test events (and orders from them are paid with GembaPay test payments, never commission). Types only.
- **1.3.0** — events carry `performers` (`[{ name, type: "person" | "group" }]`) and `organizer.url`; `organizer.name` is the
  organizer's public name for that event when set (types; the client needed no change).
- **1.2.0** — audit fixes: `verifyWebhook` throws on an empty secret and uses Web Crypto (no `node:` import, no
  `Buffer`; also accepts the body as bytes); `iterate({ cursor })` starts from that cursor; the timeout covers the
  body; the ETag cache is bounded, skips cursor pages and partner data and returns copies; invalid JSON is a
  `GembaTicketError` (`invalid_response`); `get()` returns `null` only for the API's `not_found`; `https` `baseUrl`
  required (http only for localhost); secret keys refused in browsers and hidden from logs; `Retry-After` as a date;
  types match the API (`Page.test`, test orders, `PartnerStatement`); Node 20.19+ stated everywhere.
- **1.1.1** — `engines.node` is now `>=20.19` (CommonJS `require()` of this ES module needs Node 20.19+ / 22.12+; `import` works everywhere).
- **1.1.0** — direct checkout (`orders.create`, `orders.get`), `statements()`, `verifyWebhook()`.
- **1.0.1** — type for `partnerFeePercent` (present only for partners whose sales are approved, when the organizer allows partner sales).
- **1.0.0** — first release.
