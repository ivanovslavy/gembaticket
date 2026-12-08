# gembaticket

The GembaTicket Catalog API for JavaScript — Node ≥ 18, Deno, Bun and browsers. No dependencies.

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

- **Keys:** create a free public key in the dashboard (*Partner & API keys*) and allow your domains. Test keys
  (`gt_pub_test_…`) return three sample events.
- **Caching:** answers are cached in memory by `ETag`; an unchanged answer costs a `304` (`cache: false` turns it off).
- **Errors:** `GembaTicketError` with `status`, `code` (`invalid_key`, `origin_not_allowed`, `rate_limited`,
  `bad_request`, …) and `retryAfter`. `gt.rateLimit` holds the last `X-RateLimit-*` values.
- **Partners (secret key, server only):** `gt.orders.create({ eventId, ticketTypeId, quantity, buyerEmail, returnUrl })` → `{ orderId, paymentUrl }`; `gt.orders.get(orderId)`; `gt.statements()`; and `await verifyWebhook(rawBody, req.headers["x-gembaticket-signature"], "whsec_…")` for the webhooks.
- **Node.js 20.19+ / 22.12+** for `require()`; `import` works on any current Node.
- **CommonJS:** `require("gembaticket")` on Node ≥ 22; on older Node use `await import()`.

Docs: https://docs.gembaticket.com/catalog-api · OpenAPI: https://api.gembaticket.com/v1/openapi.json ·
Terms: https://gembaticket.com/api-terms · License: MIT

## Changelog

- **1.1.1** — `engines.node` is now `>=20.19` (CommonJS `require()` of this ES module needs Node 20.19+ / 22.12+; `import` works everywhere).
- **1.1.0** — direct checkout (`orders.create`, `orders.get`), `statements()`, `verifyWebhook()`.
- **1.0.1** — type for `partnerFeePercent` (present only for partners whose sales are approved, when the organizer allows partner sales).
- **1.0.0** — first release.
