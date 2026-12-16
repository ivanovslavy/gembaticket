export type Lang = "en" | "bg" | "es";
export interface KeyName { key: string; name: string }
export interface Money { amount: string; currency: string }
export interface TicketType {
  id: string; name: string; price: Money; available: number;
  /** false also before the sale starts (saleStartsAt in the future) and after it ends — not only when sold out. */
  onSale: boolean; saleStartsAt: string | null; saleEndsAt: string | null;
}
export interface CatalogEvent {
  id: string; url: string; buyUrl: string; name: string; description: string | null; status: "active" | "ended" | "canceled";
  /** 1.4.0: "test" — a test event (test payments, never listed/indexed; only test keys see it); "live" — a real event. */
  mode: "test" | "live";
  category: { segment: KeyName | null; genre: KeyName | null; subGenre: KeyName | null };
  location: { venue: string | null; addressLine: string | null; postalCode: string | null; city: KeyName | null; country: { code: string; name: string } | null; timezone: string | null };
  startsAt: string; endsAt: string | null; images: { url: string }[]; ticketTypes: TicketType[];
  /** Over every listed ticket type (on sale or not). For "from …" use the types with onSale. */
  priceRange: { min: string; max: string; currency: string } | null; organizer: { id: string; name: string | null; url: string | null } | null;
  /** Performers / artists in the organizer's order (since 1.3.0; empty when not set). */
  performers: { name: string; type: "person" | "group" }[]; updatedAt: string;
  /** Present (true) only on the fixed sample events (test-0001 …) of the test catalog. */
  test?: boolean;
  /** Only for partners with approved sales, when the organizer allows partner sales: commission in %. */
  partnerFeePercent?: number;
}
export interface EventFilters {
  country?: string; city?: string; segment?: string; genre?: string; subGenre?: string; date?: string; from?: string; to?: string;
  q?: string; organizer?: string; status?: "active" | "ended" | "canceled"; sort?: "date" | "-date" | "created"; limit?: number; cursor?: string; lang?: Lang;
}
/** test: true on every answer of a test key. */
export interface Page<T> { data: T[]; nextCursor: string | null; total: number; test?: boolean }
export interface Category { key: string; name: string; children: Category[] }
export interface Options {
  key: string; lang?: Lang;
  /** https:// only (http:// is accepted for localhost, 127.0.0.1 and [::1]). */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** The whole request, body included. Default 15000. */
  timeoutMs?: number;
  /** ETag cache in memory (default on; at most 200 answers / ~4 MB; cursor pages and partner data are never kept). */
  cache?: boolean;
}
export declare class GembaTicketError extends Error {
  status: number;
  /** The API's error code, or http_error, network_error, timeout, invalid_response. */
  code: string;
  retryAfter: number | null;
}
export declare class GembaTicket {
  constructor(opts: Options);
  readonly baseUrl: string;
  lang?: Lang;
  timeoutMs: number;
  rateLimit: { limit: number; remaining: number; reset: number } | null;
  events: {
    list(params?: EventFilters): Promise<Page<CatalogEvent>>;
    get(id: string, params?: { lang?: Lang }): Promise<CatalogEvent | null>;
    /** params.cursor, when given, is where the walk starts. */
    iterate(params?: EventFilters): AsyncGenerator<CatalogEvent>;
  };
  categories(params?: { lang?: Lang }): Promise<Category[]>;
  countries(params?: { lang?: Lang }): Promise<{ code: string; name: string; events: number }[]>;
  cities(country: string, params?: { lang?: Lang }): Promise<{ key: string; name: string; events: number }[]>;
  feed(opts?: { updatedSince?: Date | string; lang?: Lang }): Promise<CatalogEvent[]>;
  /** Direct checkout — secret key, server side only. */
  readonly orders: {
    create(body: { eventId: string; ticketTypeId: string; quantity: number; buyerEmail: string; returnUrl: string; cancelUrl?: string }): Promise<PartnerOrder>;
    get(orderId: string): Promise<PartnerOrderStatus | null>;
  };
  statements(): Promise<PartnerStatement[]>;
  request(path: string, opts?: { raw?: boolean; method?: "GET" | "POST"; body?: unknown }): Promise<any>;
  toJSON(): { key: string; baseUrl: string; lang?: Lang };
}
export interface PartnerOrder {
  orderId: string; status: "pending_payment"; eventId: string; quantity: number; paymentUrl: string; expiresAt: string;
  /** Live orders only. */
  ticketTypeId?: string; total?: string; currency?: string; feePercent?: number; commission?: string; ticketIds?: string[];
  /** Test orders only: test is true and buyerEmail echoes the address sent. */
  test?: boolean; buyerEmail?: string;
}
export interface PartnerOrderStatus {
  orderId: string;
  /** Absent on a test order. */
  eventId?: string;
  status: "pending_payment" | "paid" | "canceled";
  tickets: { id: string; status: string; refunded: boolean; commission: number | null; commissionStatus: string | null }[];
  /** null on a test order. */
  createdAt: string | null;
  test?: boolean;
}
export interface PartnerStatement {
  id: string; number: string; kind: "monthly" | "event"; eventId: string | null; periodFrom: string; periodTo: string; currency: string;
  ticketCount: number; refundCount: number; commission: string; refundCommission: string; netCommission: string;
  status: "issued" | "paid" | "received" | "info"; paidAt: string | null; receivedAt: string | null; createdAt: string; lines: unknown;
}
/** Throws a TypeError when secret is empty or missing. rawBody: the exact body as a string or its bytes. */
export declare function verifyWebhook(rawBody: string | Uint8Array, signatureHeader: string | null | undefined, secret: string, toleranceSeconds?: number): Promise<boolean>;
export declare const VERSION: string;
export default GembaTicket;

/** Organizer API (1.5.0): your own events from your own SERVER (never a browser). Responses are the dashboard's objects. */
export interface OrganizerOptions {
  /** gt_org_live_… / gt_org_test_… (dashboard → Settings → API) */
  key: string;
  /** the private Ed25519 confirmation key (PKCS#8 PEM) — only for dangerous actions; it never leaves your server */
  confirmKey?: string; baseUrl?: string; fetch?: typeof fetch; timeoutMs?: number;
}
export class GembaTicketOrganizer {
  constructor(opts: OrganizerOptions);
  readonly mode: "live" | "test"; baseUrl: string; timeoutMs: number;
  rateLimit: { limit: number; remaining: number } | null;
  stats(): Promise<any>;
  events: {
    list(params?: { status?: string; page?: number; limit?: number }): Promise<any>;
    get(eventId: string): Promise<any>;
    create(fields: Record<string, unknown>, opts?: { poster?: Blob | Uint8Array; posterName?: string }): Promise<any>;
    update(eventId: string, fields: Record<string, unknown>): Promise<any>;
    updatePeople(eventId: string, fields: Record<string, unknown>): Promise<any>;
    deploy(eventId: string): Promise<any>;
    toggleSales(eventId: string, fields?: Record<string, unknown>): Promise<any>;
    tickets(eventId: string, params?: Record<string, string | number>): Promise<any>;
    partnerTerms(eventId: string): Promise<any>;
    setPartnerTerms(eventId: string, fields: Record<string, unknown>): Promise<any>;
    partnerSales(eventId: string): Promise<any>;
    retryRefunds(eventId: string): Promise<any>;
    /** signed with confirmKey */ changeDetails(eventId: string, fields: { eventDate: string; endDate?: string; venue: string; timezone?: string }): Promise<any>;
    /** signed with confirmKey */ cancel(eventId: string, fields: { refundMode: "auto" | "manual"; reason?: string }): Promise<any>;
    /** signed with confirmKey */ refundAll(eventId: string): Promise<any>;
  };
  ticketTypes: { /** sale / entry windows are signed with confirmKey */ schedule(ticketTypeId: string, fields: Record<string, unknown>): Promise<any> };
  tickets: { /** signed with confirmKey */ refund(ticketId: string): Promise<any>; refundInfo(ticketId: string): Promise<any> };
  discountCodes: { list(eventId: string): Promise<any>; create(eventId: string, fields: Record<string, unknown>): Promise<any>; update(codeId: string, fields: Record<string, unknown>): Promise<any>; delete(codeId: string): Promise<any> };
  request(method: string, path: string, body?: unknown, opts?: { signed?: boolean }): Promise<any>;
}
