// gembaticket (npm) — the GembaTicket Catalog API (and, since 1.5.0, the Organizer API) for JavaScript (Node ≥ 20.19, Deno, Bun, browsers). No dependencies.
// Docs: https://docs.gembaticket.com/catalog-api · OpenAPI: https://api.gembaticket.com/v1/openapi.json
const DEFAULT_BASE = "https://api.gembaticket.com/v1";
const VERSION = "1.5.2";
const KEY_RE = /^gt_(pub|sec)_(live|test)_[0-9A-Za-z]{32,40}$/;
const CACHE_MAX_ENTRIES = 200;
const CACHE_MAX_CHARS = 4_000_000; // ~ the total size of the cached JSON texts
const INSPECT = Symbol.for("nodejs.util.inspect.custom");

export class GembaTicketError extends Error {
  constructor({ status, code, message, retryAfter }) {
    super(message || code || `HTTP ${status}`);
    this.name = "GembaTicketError";
    this.status = status; this.code = code || "http_error"; this.retryAfter = retryAfter ?? null;
  }
}

function query(params = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Retry-After: seconds, or an HTTP date → seconds from now (never negative); null when absent or unreadable. */
function retryAfterOf(h) {
  if (h == null || h === "") return null;
  if (/^\d+$/.test(h.trim())) return Number(h.trim());
  const t = Date.parse(h);
  return Number.isNaN(t) ? null : Math.max(0, Math.ceil((t - Date.now()) / 1000));
}

const isBrowser = () => typeof window === "object" && window !== null && typeof window.document === "object";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function checkBaseUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new TypeError("GembaTicket: baseUrl is not a valid URL"); }
  // the key travels in a header: never in clear text, except to your own machine while developing
  if (u.protocol === "https:" || (u.protocol === "http:" && LOCAL_HOSTS.has(u.hostname))) return raw.replace(/\/+$/, "");
  throw new TypeError("GembaTicket: baseUrl must be https:// (http:// only for localhost)");
}

export class GembaTicket {
  #key; #fetch; #etags; #cacheChars = 0;

  /**
   * @param {{ key: string, lang?: "en"|"bg"|"es", baseUrl?: string, fetch?: typeof fetch, timeoutMs?: number, cache?: boolean }} opts
   */
  constructor(opts = {}) {
    if (!opts || !KEY_RE.test(String(opts.key || ""))) throw new TypeError("GembaTicket: a key like gt_pub_live_… is required");
    // a secret key in a web page is a leaked key: refuse it before it is ever sent
    if (opts.key.startsWith("gt_sec_") && isBrowser()) throw new TypeError("GembaTicket: secret keys (gt_sec_…) must never be used in a browser — call from your server");
    this.#key = opts.key;
    this.lang = opts.lang;
    this.baseUrl = checkBaseUrl(opts.baseUrl || DEFAULT_BASE);
    const f = opts.fetch || globalThis.fetch;
    if (typeof f !== "function") throw new TypeError("GembaTicket: no fetch available — pass opts.fetch");
    this.#fetch = opts.fetch ? f : f.bind(globalThis); // a browser's fetch must not be called on another object
    const t = opts.timeoutMs ?? 15000;
    if (!Number.isFinite(t) || t <= 0) throw new TypeError("GembaTicket: timeoutMs must be a positive number");
    this.timeoutMs = t;
    this.#etags = opts.cache === false ? null : new Map(); // url -> { etag, text } (If-None-Match → 304)
    this.rateLimit = null; // the last X-RateLimit-* values seen
    const self = this;
    this.events = {
      /** One page: { data, nextCursor, total } */
      list: (params = {}) => self.request(`/events${query({ lang: self.lang, ...params })}`),
      /** One event, or null when it is not in the catalog. */
      get: async (id, params = {}) => {
        try { return (await self.request(`/events/${encodeURIComponent(id)}${query({ lang: self.lang, ...params })}`)).data; }
        catch (e) { if (isNotFound(e)) return null; throw e; }
      },
      /** Every matching event, page after page: for await (const e of gt.events.iterate({ country: "BG" })) …
       *  params.cursor, when given, is where the walk starts. */
      iterate: async function* (params = {}) {
        const { cursor: start, ...rest } = params;
        let cursor = start || undefined;
        do {
          const page = await self.request(`/events${query({ lang: self.lang, ...rest, cursor })}`);
          for (const e of page.data) yield e;
          if (page.nextCursor && page.nextCursor === cursor) throw new GembaTicketError({ status: 0, code: "invalid_response", message: "The API returned the same cursor twice" });
          cursor = page.nextCursor;
        } while (cursor);
      },
    };
  }

  /**
   * Direct checkout (SECRET key, from your server only): reserves the tickets for 30 minutes and returns the payment page.
   * orders.create({ eventId, ticketTypeId, quantity, buyerEmail, returnUrl, cancelUrl? }) → { orderId, paymentUrl, … }
   */
  get orders() {
    const self = this;
    return {
      create: async (body) => (await self.request("/partner/orders", { method: "POST", body })).data,
      get: async (orderId) => { try { return (await self.request(`/partner/orders/${encodeURIComponent(orderId)}`)).data; } catch (e) { if (isNotFound(e)) return null; throw e; } },
    };
  }
  /** Your partner statements (SECRET key). */
  async statements() { return (await this.request("/partner/statements")).data; }

  async categories(params = {}) { return (await this.request(`/categories${query({ lang: this.lang, ...params })}`)).data; }
  async countries(params = {}) { return (await this.request(`/countries${query({ lang: this.lang, ...params })}`)).data; }
  async cities(country, params = {}) { return (await this.request(`/cities${query({ lang: this.lang, country, ...params })}`)).data; }

  /** All active events at once (the NDJSON feed), parsed. updatedSince: Date | ISO string for the changes only. */
  async feed({ updatedSince, lang } = {}) {
    const since = updatedSince instanceof Date ? updatedSince.toISOString() : updatedSince;
    const text = await this.request(`/feed${query({ lang: lang || this.lang, updatedSince: since })}`, { raw: true });
    return text.split("\n").filter(Boolean).map((l) => parseJson(l, 200));
  }

  async request(path, { raw = false, method = "GET", body } = {}) {
    const url = this.baseUrl + path;
    const headers = { Authorization: `Bearer ${this.#key}`, Accept: raw ? "application/x-ndjson" : "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    // Only answers that are asked for again are kept: not cursor pages (each is asked once) and not partner data.
    const cacheable = !raw && method === "GET" && this.#etags && !/[?&]cursor=/.test(path) && !path.startsWith("/partner/");
    const cached = cacheable ? this.#etags.get(url) : null;
    if (cached) headers["If-None-Match"] = cached.etag;
    if (typeof process !== "undefined" && process.versions && process.versions.node) headers["User-Agent"] = `gembaticket-sdk-js/${VERSION}`;
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), this.timeoutMs) : null;
    const fail = (e) => new GembaTicketError({ status: 0, code: e && e.name === "AbortError" ? "timeout" : "network_error", message: e && e.message });
    const fetchFn = this.#fetch;
    let res, text;
    try {
      try { res = await fetchFn(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: ctrl ? ctrl.signal : undefined }); }
      catch (e) { throw fail(e); }
      const lim = res.headers.get("x-ratelimit-limit");
      if (lim) this.rateLimit = { limit: Number(lim), remaining: Number(res.headers.get("x-ratelimit-remaining")), reset: Number(res.headers.get("x-ratelimit-reset")) };
      if (res.status === 304 && cached) {
        this.#etags.delete(url); this.#etags.set(url, cached); // most recently used last
        return JSON.parse(cached.text); // a fresh copy every time: the caller may change what it gets
      }
      // the timeout covers the body too (a slow or stalled feed must not hang)
      try { text = await res.text(); } catch (e) { throw fail(e); }
    } finally { if (timer) clearTimeout(timer); }
    if (!res.ok) {
      let e = {};
      try { const b = JSON.parse(text); if (b && typeof b.error === "object" && b.error) e = b.error; } catch { /* not json */ }
      throw new GembaTicketError({ status: res.status, code: typeof e.code === "string" ? e.code : undefined, message: typeof e.message === "string" ? e.message : undefined, retryAfter: retryAfterOf(res.headers.get("retry-after")) });
    }
    if (raw) return text;
    const data = parseJson(text, res.status);
    const etag = res.headers.get("etag");
    if (etag && cacheable) this.#remember(url, etag, text);
    return data;
  }

  #remember(url, etag, text) {
    if (text.length > CACHE_MAX_CHARS / 4) return; // one huge answer would push out everything else
    const old = this.#etags.get(url);
    if (old) { this.#cacheChars -= old.text.length; this.#etags.delete(url); }
    this.#etags.set(url, { etag, text });
    this.#cacheChars += text.length;
    while (this.#etags.size > CACHE_MAX_ENTRIES || this.#cacheChars > CACHE_MAX_CHARS) {
      const [k, v] = this.#etags.entries().next().value;
      this.#etags.delete(k); this.#cacheChars -= v.text.length;
    }
  }

  /** The key is never shown by console.log, util.inspect or JSON.stringify — only its kind. */
  toJSON() { return { key: this.#key.slice(0, 12) + "…", baseUrl: this.baseUrl, lang: this.lang }; }
  [INSPECT]() { return `GembaTicket { key: '${this.#key.slice(0, 12)}…', baseUrl: '${this.baseUrl}', lang: ${this.lang === undefined ? "undefined" : `'${this.lang}'`} }`; }
}

function parseJson(text, status) {
  try { return JSON.parse(text); }
  catch { throw new GembaTicketError({ status, code: "invalid_response", message: "The API answer is not valid JSON (a proxy page or a cut-off answer?)" }); }
}

// null only for the API's own "no such event/order"; a 404 from a wrong baseUrl or an unknown path is an error
function isNotFound(e) {
  return e instanceof GembaTicketError && e.status === 404 && e.code === "not_found" && !/^Unknown endpoint/.test(e.message);
}

const hexToBytes = (h) => { const b = new Uint8Array(h.length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16); return b; };

/**
 * Verify a webhook from GembaTicket (Web Crypto: Node ≥ 20, Deno, Bun, edge runtimes). rawBody = the exact request
 * body string, signatureHeader = the X-GembaTicket-Signature header, secret = your webhook signing secret (whsec_…).
 * An empty or missing secret is a configuration error and throws (it would let anyone sign).
 */
export async function verifyWebhook(rawBody, signatureHeader, secret, toleranceSeconds = 300) {
  if (typeof secret !== "string" || secret.trim() === "") throw new TypeError("verifyWebhook: the webhook signing secret is empty — set it (whsec_…)");
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(signatureHeader || ""));
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > toleranceSeconds) return false;
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) throw new TypeError("verifyWebhook: Web Crypto (crypto.subtle) is not available in this runtime");
  const enc = new TextEncoder();
  const key = await subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const head = enc.encode(`${m[1]}.`);
  const tail = rawBody instanceof Uint8Array ? rawBody : enc.encode(String(rawBody)); // a string, or the raw bytes (a Uint8Array, e.g. a Node buffer)
  const data = new Uint8Array(head.length + tail.length); data.set(head); data.set(tail, head.length);
  return subtle.verify("HMAC", key, hexToBytes(m[2]), data); // constant-time compare
}

// ── Organizer API (1.5.0, 16.12.2026) ────────────────────────────────────────────────────────────────────────────────
// Your own events from your own SERVER: new GembaTicketOrganizer({ key: "gt_org_test_…", confirmKey: pemString }).
// confirmKey = the private Ed25519 confirmation key (PKCS#8 PEM) you downloaded from the dashboard (Settings → API); it is
// needed only for dangerous actions (cancel, refunds, date / venue, sale and entry windows) and never leaves your server.
const ORG_KEY_RE = /^gt_org_(live|test)_[0-9A-Za-z]{40}$/;
const ORG_BASE = "https://api.gembaticket.com/v1/organizer";
const WINDOWS = ["saleStartsAt", "saleEndsAt", "validFrom", "validUntil"];
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const b64 = (buf) => { let s = ""; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s); };
function pemToDer(pem) {
  const m = /-----BEGIN PRIVATE KEY-----([\s\S]+?)-----END PRIVATE KEY-----/.exec(String(pem || ""));
  if (!m) throw new TypeError("GembaTicketOrganizer: confirmKey must be the PKCS#8 PEM from the dashboard (-----BEGIN PRIVATE KEY-----)");
  const bin = atob(m[1].replace(/\s+/g, "")); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class GembaTicketOrganizer {
  #key; #fetch; #confirmPem; #signKey = null;

  /** @param {{ key: string, confirmKey?: string, baseUrl?: string, fetch?: typeof fetch, timeoutMs?: number }} opts */
  constructor(opts = {}) {
    if (isBrowser()) throw new TypeError("GembaTicketOrganizer: the Organizer API is for servers only — never use an organizer key in a browser");
    if (!opts || !ORG_KEY_RE.test(String(opts.key || ""))) throw new TypeError("GembaTicketOrganizer: an organizer key like gt_org_test_… is required");
    this.#key = opts.key;
    this.mode = opts.key.startsWith("gt_org_live_") ? "live" : "test";
    this.#confirmPem = opts.confirmKey || null;
    if (this.#confirmPem) pemToDer(this.#confirmPem); // fail early on a wrong file
    this.baseUrl = checkBaseUrl(opts.baseUrl || ORG_BASE);
    const f = opts.fetch || globalThis.fetch;
    if (typeof f !== "function") throw new TypeError("GembaTicketOrganizer: no fetch available — pass opts.fetch");
    this.#fetch = opts.fetch ? f : f.bind(globalThis);
    const t = opts.timeoutMs ?? 30000;
    if (!Number.isFinite(t) || t <= 0) throw new TypeError("GembaTicketOrganizer: timeoutMs must be a positive number");
    this.timeoutMs = t;
    this.rateLimit = null;
    const s = this, id = (x) => encodeURIComponent(String(x));
    this.events = {
      list: (params = {}) => s.request("GET", `/events${query(params)}`),
      get: (eventId) => s.request("GET", `/events/${id(eventId)}`),
      /** create(fields, { poster?: Blob | Uint8Array, posterName? }) — a draft in the key's mode; deploy() puts it on the chain */
      create: (fields, { poster, posterName = "poster.jpg" } = {}) => s.request("POST", "/events", fields, { poster, posterName }),
      update: (eventId, fields) => s.request("PATCH", `/events/${id(eventId)}`, fields),
      updatePeople: (eventId, fields) => s.request("PATCH", `/events/${id(eventId)}/people`, fields),
      deploy: (eventId) => s.request("POST", `/events/${id(eventId)}/deploy`, {}),
      toggleSales: (eventId, fields = {}) => s.request("PATCH", `/events/${id(eventId)}/toggle-sales`, fields),
      tickets: (eventId, params = {}) => s.request("GET", `/events/${id(eventId)}/tickets${query(params)}`),
      partnerTerms: (eventId) => s.request("GET", `/events/${id(eventId)}/partner-terms`),
      setPartnerTerms: (eventId, fields) => s.request("PUT", `/events/${id(eventId)}/partner-terms`, fields),
      partnerSales: (eventId) => s.request("GET", `/events/${id(eventId)}/partner-sales`),
      retryRefunds: (eventId) => s.request("POST", `/events/${id(eventId)}/refunds/retry`, {}),
      /** signed: date, venue, time zone */
      changeDetails: (eventId, fields) => s.request("PATCH", `/events/${id(eventId)}/details`, fields, { signed: true }),
      /** signed: cancel({ refundMode: "auto" | "manual", reason? }) */
      cancel: (eventId, fields) => s.request("POST", `/events/${id(eventId)}/cancel`, fields, { signed: true }),
      /** signed: refund every buyer of a canceled event (manual refund mode) */
      refundAll: (eventId) => s.request("POST", `/events/${id(eventId)}/refunds/refund-all`, {}, { signed: true }),
    };
    this.ticketTypes = {
      /** sale / entry windows are signed automatically; other fields (order, unlock rules) are not */
      schedule: (ticketTypeId, fields) => s.request("PATCH", `/ticket-types/${id(ticketTypeId)}/schedule`, fields, { signed: WINDOWS.some((k) => fields && fields[k] !== undefined) }),
    };
    this.tickets = {
      refund: (ticketId) => s.request("POST", `/tickets/${id(ticketId)}/refund`, {}, { signed: true }),
      refundInfo: (ticketId) => s.request("GET", `/tickets/${id(ticketId)}/refund-info`),
    };
    this.discountCodes = {
      list: (eventId) => s.request("GET", `/events/${id(eventId)}/discount-codes`),
      create: (eventId, fields) => s.request("POST", `/events/${id(eventId)}/discount-codes`, fields),
      update: (codeId, fields) => s.request("PATCH", `/discount-codes/${id(codeId)}`, fields),
      delete: (codeId) => s.request("DELETE", `/discount-codes/${id(codeId)}`),
    };
  }

  stats() { return this.request("GET", "/stats"); }

  async #sign(method, url, bodyBytes) {
    if (!this.#confirmPem) throw new GembaTicketError({ status: 0, code: "confirmation_key_missing", message: "This action needs confirmKey (the PEM from dashboard → Settings → API)" });
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) throw new GembaTicketError({ status: 0, code: "unsupported", message: "Web Crypto (Ed25519) is not available in this runtime" });
    if (!this.#signKey) this.#signKey = await subtle.importKey("pkcs8", pemToDer(this.#confirmPem), { name: "Ed25519" }, false, ["sign"]);
    const u = new URL(url);
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = hex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
    const bodyHash = hex(await subtle.digest("SHA-256", bodyBytes || new Uint8Array(0)));
    const msg = new TextEncoder().encode(["GT-CONFIRM-1", method, u.pathname + u.search, bodyHash, ts, nonce].join("\n"));
    return { "X-GT-Timestamp": ts, "X-GT-Nonce": nonce, "X-GT-Signature": b64(await subtle.sign({ name: "Ed25519" }, this.#signKey, msg)) };
  }

  async request(method, path, body, { signed = false, poster, posterName } = {}) {
    const url = this.baseUrl + path;
    const headers = { Authorization: `Bearer ${this.#key}`, Accept: "application/json" };
    if (typeof process !== "undefined" && process.versions && process.versions.node) headers["User-Agent"] = `gembaticket-sdk-js/${VERSION}`;
    let payload;
    if (poster !== undefined && poster !== null) {
      const fd = new FormData();
      for (const [k, v] of Object.entries(body || {})) if (v !== undefined && v !== null) fd.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
      fd.set("poster", poster instanceof Blob ? poster : new Blob([poster]), posterName);
      payload = fd;
    } else if (body !== undefined) {
      payload = new TextEncoder().encode(JSON.stringify(body));
      headers["Content-Type"] = "application/json";
    }
    if (signed) Object.assign(headers, await this.#sign(method, url, payload instanceof Uint8Array ? payload : undefined));
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), this.timeoutMs) : null;
    let res, text;
    try {
      // 1.5.1 (audit 5): never follow a redirect — a signed request is never re-sent to another address
      try { res = await this.#fetch(url, { method, headers, body: payload, redirect: "error", signal: ctrl ? ctrl.signal : undefined }); }
      catch (e) { throw new GembaTicketError({ status: 0, code: e && e.name === "AbortError" ? "timeout" : "network_error", message: e && e.message }); }
      const lim = res.headers.get("x-ratelimit-limit");
      if (lim) this.rateLimit = { limit: Number(lim), remaining: Number(res.headers.get("x-ratelimit-remaining")) };
      try { text = await res.text(); } catch (e) { throw new GembaTicketError({ status: 0, code: "network_error", message: e && e.message }); }
    } finally { if (timer) clearTimeout(timer); }
    if (!res.ok) {
      let e = {};
      try { const b = JSON.parse(text); if (b && typeof b.error === "object" && b.error) e = b.error; } catch { /* not json */ }
      throw new GembaTicketError({ status: res.status, code: typeof e.code === "string" ? e.code : undefined, message: typeof e.message === "string" ? e.message : undefined, retryAfter: retryAfterOf(res.headers.get("retry-after")) });
    }
    return parseJson(text, res.status);
  }

  toJSON() { return { key: this.#key.slice(0, 12) + "…", baseUrl: this.baseUrl, mode: this.mode, confirmKey: this.#confirmPem ? "set" : null }; }
  [INSPECT]() { return `GembaTicketOrganizer { key: '${this.#key.slice(0, 12)}…', mode: '${this.mode}', confirmKey: ${this.#confirmPem ? "'set'" : "null"} }`; }
}

export default GembaTicket;
export { VERSION };
