// One price reading from a single source, as returned by /api/prices* and
// stored on LegoSet.marketPrices. Previously this shape existed only as an
// `any` index signature, so every read (priceHuf, price, url, store) was
// unchecked and a typo in a field name compiled fine.
//
// Here rather than in src/types.ts (which re-exports both) so code outside
// the web app, such as the desktop's Planned Sets route, narrows the same way.
export interface PriceQuote {
  price: number;
  priceHuf: number;
  priceEur?: number;
  store?: string;
  url?: string;
  /** The shop's own title and image for the listing (desktop scraper only). */
  title?: string;
  image?: string;
  /**
   * A Clubcard price (Tesco), in the source's currency and in forints, below
   * `price`. It needs a Clubcard, so it sits beside the regular price and
   * never replaces it; clubcardUntil (ISO) is when it ends.
   */
  clubcardPrice?: number;
  clubcardPriceHuf?: number;
  clubcardUntil?: string;
}

/** Narrows a MarketPrices entry to a real quote, skipping the metadata keys. */
export function isPriceQuote(v: unknown): v is PriceQuote {
  return typeof v === 'object' && v !== null && typeof (v as PriceQuote).priceHuf === 'number';
}

/**
 * A quote's Clubcard price (Tesco), in forints and in the source's currency,
 * while it runs and while it beats the regular price; null otherwise. It needs
 * a Clubcard, so callers show it beside the regular price, never instead.
 */
export function liveClubcard(
  quote: PriceQuote,
  now: number = Date.now()
): { priceHuf: number; price: number; until: string | null } | null {
  const huf = quote.clubcardPriceHuf;
  if (typeof huf !== 'number' || !(huf > 0) || !(huf < quote.priceHuf)) return null;
  const until = typeof quote.clubcardUntil === 'string' ? Date.parse(quote.clubcardUntil) : NaN;
  if (Number.isFinite(until) && now >= until) return null;
  const price = quote.clubcardPrice;
  return {
    priceHuf: huf,
    price: typeof price === 'number' && price > 0 ? price : huf,
    until: Number.isFinite(until) ? new Date(until).toISOString() : null,
  };
}
