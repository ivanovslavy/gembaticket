// gembaticket (npm) — the GembaTicket Catalog API for JavaScript (Node ≥ 18, Deno, Bun, browsers). No dependencies.
// Docs: https://docs.gembaticket.com/catalog-api · OpenAPI: https://api.gembaticket.com/v1/openapi.json
const DEFAULT_BASE = "https://api.gembaticket.com/v1";
const VERSION = "1.1.1";
const KEY_RE = /^gt_(pub|sec)_(live|test)_[0-9A-Za-z]{32,40}$/;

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

export class GembaTicket {
  /**
   * @param {{ key: string, lang?: "en"|"bg"|"es", baseUrl?: string, fetch?: typeof fetch, timeoutMs?: number, cache?: boolean }} opts
   */
  constructor(opts = {}) {
    if (!opts || !KEY_RE.test(String(opts.key || ""))) throw new TypeError("GembaTicket: a key like gt_pub_live_… is required");
    this.key = opts.key;
    this.lang = opts.lang;
    this.baseUrl = (opts.baseUrl || DEFAULT_BASE).replace(/\/+$/, "");
    this.fetch = opts.fetch || globalThis.fetch;
    if (typeof this.fetch !== "function") throw new TypeError("GembaTicket: no fetch available — pass opts.fetch");
    this.timeoutMs = opts.timeoutMs ?? 15000;
    this.etags = opts.cache === false ? null : new Map(); // url -> { etag, body } (If-None-Match → 304)
    this.rateLimit = null; // the last X-RateLimit-* values seen
    const self = this;
    this.events = {
      /** One page: { data, nextCursor, total } */
      list: (params = {}) => self.request(`/events${query({ lang: self.lang, ...params })}`),
      /** One event, or null when it is not in the catalog. */
      get: async (id, params = {}) => {
        try { return (await self.request(`/events/${encodeURIComponent(id)}${query({ lang: self.lang, ...params })}`)).data; }
        catch (e) { if (e instanceof GembaTicketError && e.status === 404) return null; throw e; }
      },
      /** Every matching event, page after page: for await (const e of gt.events.iterate({ country: "BG" })) … */
      iterate: async function* (params = {}) {
        let cursor;
        do {
          const page = await self.request(`/events${query({ lang: self.lang, ...params, cursor })}`);
          for (const e of page.data) yield e;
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
      get: async (orderId) => { try { return (await self.request(`/partner/orders/${encodeURIComponent(orderId)}`)).data; } catch (e) { if (e instanceof GembaTicketError && e.status === 404) return null; throw e; } },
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
    return text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  }

  async request(path, { raw = false, method = "GET", body } = {}) {
    const url = this.baseUrl + path;
    const headers = { Authorization: `Bearer ${this.key}`, Accept: raw ? "application/x-ndjson" : "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const cached = !raw && method === "GET" && this.etags ? this.etags.get(url) : null;
    if (cached) headers["If-None-Match"] = cached.etag;
    if (typeof process !== "undefined" && process.versions && process.versions.node) headers["User-Agent"] = `gembaticket-sdk-js/${VERSION}`;
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), this.timeoutMs) : null;
    let res;
    try { res = await this.fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: ctrl ? ctrl.signal : undefined }); }
    catch (e) { throw new GembaTicketError({ status: 0, code: e && e.name === "AbortError" ? "timeout" : "network_error", message: e && e.message }); }
    finally { if (timer) clearTimeout(timer); }
    const lim = res.headers.get("x-ratelimit-limit");
    if (lim) this.rateLimit = { limit: Number(lim), remaining: Number(res.headers.get("x-ratelimit-remaining")), reset: Number(res.headers.get("x-ratelimit-reset")) };
    if (res.status === 304 && cached) return cached.body;
    if (!res.ok) {
      let body = null; try { body = await res.json(); } catch { /* not json */ }
      const e = (body && body.error) || {};
      throw new GembaTicketError({ status: res.status, code: e.code, message: e.message, retryAfter: res.headers.get("retry-after") ? Number(res.headers.get("retry-after")) : null });
    }
    if (raw) return res.text();
    const data = await res.json();
    const etag = res.headers.get("etag");
    if (etag && this.etags && method === "GET") { this.etags.set(url, { etag, body: data }); if (this.etags.size > 500) this.etags.delete(this.etags.keys().next().value); }
    return data;
  }
}

/**
 * Verify a webhook from GembaTicket (Node: uses node:crypto). rawBody = the exact request body string,
 * signatureHeader = the X-GembaTicket-Signature header, secret = your webhook signing secret (whsec_…).
 */
export async function verifyWebhook(rawBody, signatureHeader, secret, toleranceSeconds = 300) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(signatureHeader || ""));
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > toleranceSeconds) return false;
  const { createHmac, timingSafeEqual } = await import("node:crypto");
  const exp = Buffer.from(createHmac("sha256", secret).update(`${m[1]}.${rawBody}`).digest("hex")), got = Buffer.from(m[2]);
  return exp.length === got.length && timingSafeEqual(exp, got);
}

export default GembaTicket;
export { VERSION };
