// Tesco's Hungarian online shop (bevasarlas.tesco.hu), as a built-in lookup,
// read on the desktop only.
//
// Its pages sit behind Akamai's bot wall: a plain HTTP read gets a 403 error
// page, and so does a headless browser. The desktop reads the search page in
// a fresh session of the installed Microsoft Edge (PriceScraper's
// fetchFreshPageHtml), whose cookies and storage are dropped after the read;
// nothing is signed in to. The web has no such browser, so the website never
// asks Tesco, and neither does Gemini.
//
// The page carries the shop's own data as JSON (the application/discover+json
// script, the Apollo cache of its page shell): ProductType entries with the
// regular price (price.actual) and their promotions. A CLUBCARD_PRICING
// promotion is the Clubcard price. That needs a Clubcard, so it is kept next
// to the regular price, never in its place.

import { cleanSetNumber } from './kocka.js';

export const TESCO_ORIGIN = 'https://bevasarlas.tesco.hu';

export const tescoSearchUrl = (setNumber: string): string =>
  `${TESCO_ORIGIN}/shop/hu-HU/search?query=${encodeURIComponent(setNumber)}`;

export const tescoProductUrl = (productId: string): string =>
  `${TESCO_ORIGIN}/shop/hu-HU/products/${encodeURIComponent(productId)}`;

export interface TescoPrice {
  url: string;
  /** The regular price, in forints. */
  price: number;
  currency: 'HUF';
  /** The Clubcard price, in forints, while it runs; below the regular price. */
  clubcardPrice?: number;
  /** When the Clubcard price ends (ISO), when the shop says. */
  clubcardUntil?: string;
}

/** The page had none of the shop's product data: its error page, or a bot wall. */
export class TescoRefused extends Error {}

type Entry = Record<string, unknown>;

const isEntry = (v: unknown): v is Entry => !!v && typeof v === 'object' && !Array.isArray(v);

/** The Apollo cache entries of every discover+json script on the page, or null when it has none. */
export function readProductCache(html: string): Record<string, Entry> | null {
  const scripts = String(html).matchAll(
    /<script\b[^>]*\btype\s*=\s*["']application\/discover\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );
  let cache: Record<string, Entry> | null = null;
  for (const [, body] of scripts) {
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      continue;
    }
    if (!isEntry(data)) continue;
    for (const part of Object.values(data)) {
      const apollo = isEntry(part) && isEntry(part.props) ? part.props.apolloCache : null;
      if (isEntry(apollo)) cache = { ...(cache ?? {}), ...(apollo as Record<string, Entry>) };
    }
  }
  return cache;
}

const positive = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;

const titleOf = (html: string): string =>
  /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';

/** The set number as a whole word of the title, beside the LEGO name: not 7546 or 754610. */
const namesSet = (title: string, setNumber: string): boolean =>
  /\blego\b/i.test(title) && title.split(/[^0-9a-z]+/i).includes(setNumber);

/** "13990 Ft Clubcarddal", "13 990 Ft 25% kedvezmény Clubcarddal": the amount it starts with. */
const leadingForints = (text: unknown): number | null => {
  const s = typeof text === 'string' ? text : '';
  const m = /^\s*(\d{1,3}(?:[ .\u00a0\u202f]\d{3})+|\d+)\s*Ft\b/i.exec(s);
  return m ? positive(Number(m[1].replace(/\D/g, ''))) : null;
};

const timeOf = (v: unknown): number | null => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** The lowest Clubcard price of a product's promotions that runs at `now` and beats `regular`. */
function clubcardOf(
  product: Entry,
  cache: Record<string, Entry>,
  regular: number,
  now: number
): { price: number; until?: string } | null {
  let best: { price: number; until?: string } | null = null;
  const promotions: unknown[] = Array.isArray(product.promotions) ? product.promotions : [];
  for (const item of promotions) {
    const ref = isEntry(item) && typeof item.__ref === 'string' ? cache[item.__ref] : item;
    const promo = isEntry(ref) ? ref : null;
    if (!promo || !Array.isArray(promo.attributes)) continue;
    if (!promo.attributes.includes('CLUBCARD_PRICING')) continue;
    const start = timeOf(promo.startDate);
    const end = timeOf(promo.endDate);
    if ((start !== null && now < start) || (end !== null && now >= end)) continue;
    const meta = isEntry(promo.metaData) && isEntry(promo.metaData.seo) ? promo.metaData.seo : {};
    const price = positive(meta.afterDiscountPrice) ?? leadingForints(promo.description);
    if (price === null || price >= regular) continue;
    if (!best || price < best.price) {
      best = { price, ...(end !== null ? { until: new Date(end).toISOString() } : {}) };
    }
  }
  return best;
}

/**
 * The set's price on a Tesco search or product page: the product whose title
 * names the set (the LEGO name and the exact set number), for sale, the
 * cheapest when several do, with its Clubcard price while one runs. Null when
 * the page lists no such product (a search with no match answers with near
 * ones). Throws TescoRefused for a page without the shop's product data.
 */
export function parseTescoPage(
  html: string,
  setNumber: string,
  now: number = Date.now()
): TescoPrice | null {
  const set = cleanSetNumber(setNumber);
  const cache = readProductCache(html);
  if (!cache) {
    const title = titleOf(String(html));
    throw new TescoRefused(`tesco.hu sent no product data${title ? ` ("${title}")` : ''}`);
  }
  if (!set) return null;
  let best: TescoPrice | null = null;
  for (const entry of Object.values(cache)) {
    if (!isEntry(entry) || entry.__typename !== 'ProductType') continue;
    const id = typeof entry.id === 'string' && /^\d+$/.test(entry.id) ? entry.id : null;
    const title = typeof entry.title === 'string' ? entry.title : '';
    const price = isEntry(entry.price) ? positive(entry.price.actual) : null;
    if (!id || price === null || entry.isForSale !== true || !namesSet(title, set)) continue;
    if (best && best.price <= price) continue;
    const clubcard = clubcardOf(entry, cache, price, now);
    best = {
      url: tescoProductUrl(id),
      price,
      currency: 'HUF',
      ...(clubcard
        ? {
            clubcardPrice: clubcard.price,
            ...(clubcard.until ? { clubcardUntil: clubcard.until } : {}),
          }
        : {}),
    };
  }
  return best;
}

export interface TescoOptions {
  /** A page's HTML, read in a fresh browser session; null when it could not be read. */
  read: (url: string) => Promise<string | null>;
  now?: () => number;
}

/** A Tesco reader: one search page per set, through `read`. */
export function createTesco(options: TescoOptions) {
  const now = options.now ?? Date.now;
  return {
    async lookup(setNumber: string): Promise<TescoPrice | null> {
      const set = cleanSetNumber(setNumber);
      if (!set) return null;
      const html = await options.read(tescoSearchUrl(set));
      if (html === null) throw new TescoRefused('tesco.hu could not be read');
      return parseTescoPage(html, set, now());
    },
  };
}
