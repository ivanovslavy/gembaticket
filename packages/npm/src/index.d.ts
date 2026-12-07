export type Lang = "en" | "bg" | "es";
export interface KeyName { key: string; name: string }
export interface Money { amount: string; currency: string }
export interface TicketType { id: string; name: string; price: Money; available: number; onSale: boolean; saleStartsAt: string | null; saleEndsAt: string | null }
export interface CatalogEvent {
  id: string; url: string; buyUrl: string; name: string; description: string | null; status: "active" | "ended" | "canceled";
  category: { segment: KeyName | null; genre: KeyName | null; subGenre: KeyName | null };
  location: { venue: string | null; addressLine: string | null; postalCode: string | null; city: KeyName | null; country: { code: string; name: string } | null; timezone: string | null };
  startsAt: string; endsAt: string | null; images: { url: string }[]; ticketTypes: TicketType[];
  priceRange: { min: string; max: string; currency: string } | null; organizer: { id: string; name: string | null } | null; updatedAt: string; test?: boolean;
  /** Only for partners with approved sales, when the organizer allows partner sales: commission in %. */
  partnerFeePercent?: number;
}
export interface EventFilters {
  country?: string; city?: string; segment?: string; genre?: string; subGenre?: string; date?: string; from?: string; to?: string;
  q?: string; organizer?: string; status?: "active" | "ended" | "canceled"; sort?: "date" | "-date" | "created"; limit?: number; cursor?: string; lang?: Lang;
}
export interface Page<T> { data: T[]; nextCursor: string | null; total: number }
export interface Category { key: string; name: string; children: Category[] }
export interface Options { key: string; lang?: Lang; baseUrl?: string; fetch?: typeof fetch; timeoutMs?: number; cache?: boolean }
export declare class GembaTicketError extends Error { status: number; code: string; retryAfter: number | null }
export declare class GembaTicket {
  constructor(opts: Options);
  rateLimit: { limit: number; remaining: number; reset: number } | null;
  events: {
    list(params?: EventFilters): Promise<Page<CatalogEvent>>;
    get(id: string, params?: { lang?: Lang }): Promise<CatalogEvent | null>;
    iterate(params?: Omit<EventFilters, "cursor">): AsyncGenerator<CatalogEvent>;
  };
  categories(params?: { lang?: Lang }): Promise<Category[]>;
  countries(params?: { lang?: Lang }): Promise<{ code: string; name: string; events: number }[]>;
  cities(country: string, params?: { lang?: Lang }): Promise<{ key: string; name: string; events: number }[]>;
  feed(opts?: { updatedSince?: Date | string; lang?: Lang }): Promise<CatalogEvent[]>;
  /** Direct checkout — secret key, server side only. */
  orders: {
    create(body: { eventId: string; ticketTypeId: string; quantity: number; buyerEmail: string; returnUrl: string; cancelUrl?: string }): Promise<PartnerOrder>;
    get(orderId: string): Promise<PartnerOrderStatus | null>;
  };
  statements(): Promise<Record<string, unknown>[]>;
}
export interface PartnerOrder { orderId: string; status: "pending_payment"; eventId: string; quantity: number; paymentUrl: string; expiresAt: string; total?: string; currency?: string; feePercent?: number; commission?: string; ticketIds?: string[]; test?: boolean }
export interface PartnerOrderStatus { orderId: string; eventId: string; status: "pending_payment" | "paid" | "canceled"; tickets: { id: string; status: string; refunded: boolean; commission: number | null; commissionStatus: string | null }[]; createdAt: string }
export declare function verifyWebhook(rawBody: string, signatureHeader: string, secret: string, toleranceSeconds?: number): Promise<boolean>;
export declare const VERSION: string;
export default GembaTicket;
