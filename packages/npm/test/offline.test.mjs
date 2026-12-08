// Offline tests against a local mock server (no key, no network): one test per fix of the 08.12.2026 audit.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { inspect } from "node:util";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { GembaTicket, GembaTicketError, verifyWebhook, VERSION } from "../src/index.mjs";

const KEY = "gt_pub_test_" + "a".repeat(32), SEC = "gt_sec_live_" + "b".repeat(32);
let srv, base, hits = [];
const ev = (id) => ({ id, name: `Event ${id}`, ticketTypes: [] });
before(async () => {
  srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x"); hits.push({ path: u.pathname, search: u.search, inm: req.headers["if-none-match"] || null });
    const json = (status, body, h = {}) => { res.writeHead(status, { "Content-Type": "application/json", ...h }); res.end(JSON.stringify(body)); };
    if (u.pathname === "/v1/slow-body") { res.writeHead(200, { "Content-Type": "application/x-ndjson" }); res.write('{"id":"1"}\n'); setTimeout(() => res.end('{"id":"2"}\n'), 1500); return; }
    if (u.pathname === "/v1/feed") { res.writeHead(200, { "Content-Type": "application/x-ndjson" }); res.end('{"id":"1"}\n{"id":"2"\n'); return; }
    if (u.pathname === "/v1/events" && u.searchParams.get("html")) { res.writeHead(200, { "Content-Type": "text/html" }); res.end("<html>proxy</html>"); return; }
    if (u.pathname === "/v1/events" && u.searchParams.get("loop")) return json(200, { data: [ev("L")], nextCursor: "SAME", total: 1 });
    if (u.pathname === "/v1/events") {
      const c = u.searchParams.get("cursor");
      const pages = { "": { data: [ev("1")], nextCursor: "C2" }, C2: { data: [ev("2")], nextCursor: "C3" }, C3: { data: [ev("3")], nextCursor: null } };
      const p = pages[c || ""]; const etag = `"e-${c || "0"}"`;
      if (req.headers["if-none-match"] === etag) { res.writeHead(304, { ETag: etag }); return res.end(); }
      return json(200, { ...p, total: 3 }, { ETag: etag, "X-RateLimit-Limit": "600", "X-RateLimit-Remaining": "599", "X-RateLimit-Reset": "1" });
    }
    if (u.pathname === "/v1/events/missing") return json(404, { error: { code: "not_found", message: "No such event in the catalog" } });
    if (u.pathname === "/v1/partner/orders/missing") return json(404, { error: { code: "not_found", message: "No such order of yours" } });
    if (u.pathname === "/v1/partner/statements") return json(200, { data: [{ id: "s1" }] }, { ETag: '"st"' });
    if (u.pathname === "/v1/limited") return json(429, { error: { code: "rate_limited", message: "x" } }, { "Retry-After": new Date(Date.now() + 120e3).toUTCString() });
    if (u.pathname.startsWith("/v1/")) return json(404, { error: { code: "not_found", message: "Unknown endpoint — see /v1/openapi.json" } });
    return json(404, { error: "Not found" }); // what the host answers outside /v1 (a wrong baseUrl)
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${srv.address().port}/v1`;
});
after(() => srv.close());
const gt = (o = {}) => new GembaTicket({ key: KEY, baseUrl: base, ...o });

test("M1 verifyWebhook refuses an empty or missing secret", async () => {
  const body = '{"event":"order.paid"}', t = Math.floor(Date.now() / 1000);
  const h = `t=${t},v1=${createHmac("sha256", "").update(`${t}.${body}`).digest("hex")}`;
  for (const s of ["", "  ", undefined, null, false]) await assert.rejects(verifyWebhook(body, h, s), TypeError);
});
test("M1/L16 verifyWebhook (Web Crypto): valid passes, tampered/old/missing header fails, Buffer body works", async () => {
  const secret = "whsec_x", body = '{"event":"order.paid"}', t = Math.floor(Date.now() / 1000);
  const sig = (tt, b) => `t=${tt},v1=${createHmac("sha256", secret).update(`${tt}.${b}`).digest("hex")}`;
  assert.equal(await verifyWebhook(body, sig(t, body), secret), true);
  assert.equal(await verifyWebhook(Buffer.from(body), sig(t, body), secret), true);
  assert.equal(await verifyWebhook(body + " ", sig(t, body), secret), false);
  assert.equal(await verifyWebhook(body, sig(t - 1000, body), secret), false);
  assert.equal(await verifyWebhook(body, undefined, secret), false);
  assert.equal(await verifyWebhook(body, sig(t, body) + "\n", secret), false);
});
test("L16 the module has no node: import and no Buffer", async () => {
  const src = await (await import("node:fs/promises")).readFile(new URL("../src/index.mjs", import.meta.url), "utf8");
  assert.ok(!/node:|\bBuffer\b|require\(/.test(src));
});
test("M5 iterate: a start cursor is honoured and the walk advances; a repeated cursor stops", async () => {
  const ids = []; for await (const e of gt().events.iterate({ cursor: "C2" })) ids.push(e.id);
  assert.deepEqual(ids, ["2", "3"]);
  const all = []; for await (const e of gt().events.iterate()) all.push(e.id);
  assert.deepEqual(all, ["1", "2", "3"]);
  await assert.rejects((async () => { for await (const _ of gt().events.iterate({ loop: 1 })) { /* */ } })(), (e) => e.code === "invalid_response");
});
test("L1 the timeout covers the body", async () => {
  const t0 = Date.now();
  await assert.rejects(gt({ timeoutMs: 500 }).request("/slow-body", { raw: true }), (e) => e instanceof GembaTicketError && e.code === "timeout");
  assert.ok(Date.now() - t0 < 1400);
});
test("L2 cache: cursor pages and partner answers are not kept; L3: every answer is a fresh copy", async () => {
  const g = gt({ key: KEY });
  hits = [];
  const a = await g.events.list(); a.data[0].id = "MUTATED";
  const b = await g.events.list();
  assert.equal(hits[1].inm, '"e-0"'); assert.equal(b.data[0].id, "1");
  hits = [];
  await g.events.list({ cursor: "C2" }); await g.events.list({ cursor: "C2" });
  assert.deepEqual(hits.map((h) => h.inm), [null, null]);
});
test("L2 cache is bounded (200 entries)", async () => {
  const g = gt(); for (let i = 0; i < 230; i++) await g.events.list({ q: `x${i}` });
  hits = []; await g.events.list({ q: "x0" }); await g.events.list({ q: "x229" });
  assert.deepEqual(hits.map((h) => h.inm), [null, '"e-0"']);
});
test("L5 a secret key is refused in a browser; the key never shows in console.log/inspect/JSON", () => {
  globalThis.window = { document: {} };
  try { assert.throws(() => new GembaTicket({ key: SEC, baseUrl: base }), /never be used in a browser/); new GembaTicket({ key: KEY, baseUrl: base }); }
  finally { delete globalThis.window; }
  const g = new GembaTicket({ key: SEC, baseUrl: base });
  for (const s of [inspect(g), JSON.stringify(g), inspect(g, { showHidden: true }), String(Object.keys(g))]) assert.ok(!s.includes("b".repeat(32)), s);
  assert.equal(g.key, undefined);
});
test("L8 invalid JSON is a GembaTicketError (page and feed line)", async () => {
  await assert.rejects(gt().events.list({ html: 1 }), (e) => e instanceof GembaTicketError && e.code === "invalid_response" && e.status === 200);
  await assert.rejects(gt().feed(), (e) => e instanceof GembaTicketError && e.code === "invalid_response");
});
test("L9 null only for the API's not_found; an unknown endpoint or a wrong baseUrl throws", async () => {
  assert.equal(await gt().events.get("missing"), null);
  assert.equal(await new GembaTicket({ key: SEC, baseUrl: base }).orders.get("missing"), null);
  await assert.rejects(new GembaTicket({ key: SEC, baseUrl: base + "/nope" }).orders.get("missing"), (e) => e.status === 404);
  await assert.rejects(new GembaTicket({ key: KEY, baseUrl: base.replace(/\/v1$/, "") }).events.get("missing"), (e) => e.status === 404 && e.code === "http_error");
});
test("I2 Retry-After as an HTTP date becomes seconds", async () => {
  await assert.rejects(gt().request("/limited"), (e) => e.code === "rate_limited" && e.retryAfter > 100 && e.retryAfter <= 121);
});
test("I4 baseUrl must be https (http only for localhost); timeoutMs must be positive", () => {
  assert.throws(() => new GembaTicket({ key: KEY, baseUrl: "http://api.example.com/v1" }), /https/);
  assert.throws(() => new GembaTicket({ key: KEY, baseUrl: "not a url" }), TypeError);
  for (const u of ["http://localhost:3100/v1", "http://127.0.0.1/v1", "http://[::1]:8080/v1", "https://api.example.com/v1/"]) new GembaTicket({ key: KEY, baseUrl: u });
  assert.equal(new GembaTicket({ key: KEY, baseUrl: "https://a.example/v1///" }).baseUrl, "https://a.example/v1");
  for (const t of [0, -1, NaN, Infinity]) assert.throws(() => new GembaTicket({ key: KEY, timeoutMs: t }), TypeError);
});
test("rateLimit is read; the default fetch is called unbound (browser-safe)", async () => {
  const g = gt(); await g.events.list(); assert.deepEqual(g.rateLimit, { limit: 600, remaining: 599, reset: 1 });
  let thisArg = "unset"; const f = function (...a) { thisArg = this; return fetch(...a); };
  await new GembaTicket({ key: KEY, baseUrl: base, fetch: f }).events.list({ q: "this" });
  assert.notEqual(thisArg, "unset"); assert.ok(!(thisArg instanceof GembaTicket));
});
test("version and CommonJS require", () => {
  assert.equal(VERSION, JSON.parse(require("node:fs").readFileSync(new URL("../package.json", import.meta.url))).version);
  const m = createRequire(import.meta.url)("../src/index.cjs");
  assert.equal(typeof m.GembaTicket, "function"); assert.equal(typeof m.verifyWebhook, "function");
});
const require = createRequire(import.meta.url);
