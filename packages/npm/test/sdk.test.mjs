// Runs against the live API with a temporary TEST key (sample events + the organizers' test events) and LIVE key (2 temporary
// live events made for the run).
// Without GT_TEST_KEY / GT_LIVE_KEY / GT_SEC_TEST_KEY those tests are skipped; test/offline.test.mjs needs no key.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { GembaTicket, GembaTicketError } from "../src/index.mjs";
const T = process.env.GT_TEST_KEY, L = process.env.GT_LIVE_KEY, S = process.env.GT_SEC_TEST_KEY;
const needT = { skip: !T && "GT_TEST_KEY not set" }, needL = { skip: !L && "GT_LIVE_KEY not set" }, needTL = { skip: !(T && L) && "GT_TEST_KEY/GT_LIVE_KEY not set" }, needS = { skip: !(S && T) && "GT_SEC_TEST_KEY not set" };

test("constructor refuses a missing or malformed key", () => {
  assert.throws(() => new GembaTicket({}), TypeError);
  assert.throws(() => new GembaTicket({ key: "abc" }), TypeError);
});
test("test key: the three sample events (+ the organizers' test events, 1.4.0), in Bulgarian", needT, async () => {
  const gt = new GembaTicket({ key: T, lang: "bg" });
  const p = await gt.events.list();
  const samples = p.data.filter((e) => e.test);
  assert.equal(samples.length, 3); assert.ok(samples.every((e) => e.id.startsWith("test-") && e.mode === "test"));
  assert.ok(p.data.every((e) => e.mode === "test")); assert.equal(p.total, p.data.length);
  assert.equal(samples[0].location.city.name, "Варна");
  assert.equal((await gt.events.list({ segment: "sports" })).data.filter((e) => e.test).length, 1);
  assert.ok(gt.rateLimit && gt.rateLimit.limit === 600);
});
test("get: one event, and null when it is not in the catalog", needT, async () => {
  const gt = new GembaTicket({ key: T });
  assert.equal((await gt.events.get("test-0002")).name, "Sample: Derby Match");
  assert.equal(await gt.events.get("00000000-0000-0000-0000-000000000000"), null);
});
test("iterate walks every page (live, limit 1)", needL, async () => {
  const gt = new GembaTicket({ key: L });
  const seen = []; for await (const e of gt.events.iterate({ limit: 1 })) seen.push(e.id);
  assert.equal(seen.length, 2); assert.notEqual(seen[0], seen[1]);
});
test("ETag: the second identical call is a 304 served from memory", needL, async () => {
  let n304 = 0; const f = async (...a) => { const r = await fetch(...a); if (r.status === 304) n304++; return r; };
  const gt = new GembaTicket({ key: L, fetch: f });
  const a = await gt.events.list({ country: "BG" }), b = await gt.events.list({ country: "BG" });
  assert.equal(n304, 1); assert.deepEqual(a, b);
});
test("categories, countries, cities", needL, async () => {
  const gt = new GembaTicket({ key: L, lang: "es" });
  assert.equal((await gt.categories()).find((c) => c.key === "music").name, "Música");
  assert.ok((await gt.countries()).some((c) => c.code === "BG"));
  assert.deepEqual((await gt.cities("BG")).map((c) => c.key).sort(), ["burgas", "varna"]);
});
test("feed: parsed NDJSON, buyUrl with the partner code, updatedSince", needL, async () => {
  const gt = new GembaTicket({ key: L });
  const all = await gt.feed();
  assert.equal(all.length, 2); assert.ok(all.every((e) => /\?ref=P-/.test(e.buyUrl)));
  assert.equal((await gt.feed({ updatedSince: new Date(Date.now() + 3600e3) })).length, 0);
});
test("live, no key needed: an unknown key is GembaTicketError invalid_key 401", async () => {
  const gt = new GembaTicket({ key: "gt_pub_live_" + "x".repeat(32) });
  await assert.rejects(gt.events.list(), (e) => e instanceof GembaTicketError && e.status === 401 && e.code === "invalid_key");
});
test("errors are GembaTicketError with the API code", needT, async () => {
  const g2 = new GembaTicket({ key: T });
  await assert.rejects(g2.events.list({ status: "bogus" }), (e) => e.code === "bad_request" && e.status === 400);
});
test("CommonJS require works", () => {
  const req = createRequire(import.meta.url);
  const m = req("../src/index.cjs");
  assert.equal(typeof m.GembaTicket, "function");
});
test("direct checkout with a secret TEST key: a test order for a sample event", needS, async () => {
  const { GembaTicket } = await import("../src/index.mjs");
  const gt = new GembaTicket({ key: process.env.GT_SEC_TEST_KEY });
  const o = await gt.orders.create({ eventId: "test-0001", ticketTypeId: "1", quantity: 2, buyerEmail: "buyer@example.com", returnUrl: "https://mojsait.bg/thanks" });
  assert.equal(o.test, true); assert.ok(o.orderId.startsWith("test-order-")); assert.ok(o.paymentUrl.includes("?ref=P-"));
  await assert.rejects(gt.orders.create({ eventId: "test-0001", quantity: 11, buyerEmail: "b@example.com", returnUrl: "https://mojsait.bg/x" }), (e) => e.status === 400);
});
test("a public key cannot create orders", needS, async () => {
  const { GembaTicket } = await import("../src/index.mjs");
  await assert.rejects(new GembaTicket({ key: process.env.GT_TEST_KEY }).orders.create({ eventId: "test-0001", quantity: 1, buyerEmail: "b@example.com", returnUrl: "https://mojsait.bg/x" }), (e) => e.code === "secret_key_required");
});
test("verifyWebhook: a valid signature passes, a tampered body or old timestamp does not", async () => {
  const { verifyWebhook } = await import("../src/index.mjs");
  const { createHmac } = await import("node:crypto");
  const secret = "whsec_test", body = JSON.stringify({ event: "order.paid" }), t = Math.floor(Date.now() / 1000);
  const h = `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
  assert.equal(await verifyWebhook(body, h, secret), true);
  assert.equal(await verifyWebhook(body + " ", h, secret), false);
  const old = t - 1000; assert.equal(await verifyWebhook(body, `t=${old},v1=${createHmac("sha256", secret).update(`${old}.${body}`).digest("hex")}`, secret), false);
});
