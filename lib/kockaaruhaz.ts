/**
 * KockaÁruház (www.kockaaruhaz.hu), a Hungarian LEGO webshop, a different shop from kocka.hu
 * (lib/kocka.ts): the price of a LEGO set, found by its set number. It is a built-in price source
 * (id 'kockaaruhaz', lib/priceSources.ts) whose URL template is the shop's own search, a plain GET.
 * The server reads that page with this lookup, on the web and in the desktop app alike, never
 * Gemini or the desktop browser.
 *
 * Not a scraping recipe: a discounted card shows the old price inside the price element
 * (<span class="product_list_element_price sale"><span class="sale_original_price">4 489 Ft</span>
 * 3 590 Ft</span>), which a recipe reads as the price. Every card also carries schema.org
 * microdata (mpn, price, priceCurrency, availability), and that is what this reads: the current
 * price, discount included.
 *
 * Only a card whose mpn is exactly the set number counts (a damaged-box copy of 76424 is
 * "76424serult"), only a LEGO one priced in forints, and not one out of stock. Only the price and
 * the product page are kept: the shop's terms reserve its texts and pictures.
 *
 * One request at a time with a pause in between, a browser's User-Agent, no cookies sent back
 * and no redirect followed.
 */
import { cleanSetNumber } from './kocka.js';

const ORIGIN = 'https://www.kockaaruhaz.hu';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0';
const ACCEPT_HTML = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
const REQUEST_TIMEOUT_MS = 30_000;
// Be gentle with the shop: one request at a time, with a pause in between.
const PAUSE_MS = 1_500;

/** A set's price on kockaaruhaz.hu, in forints, with the product page it was read from. */
export interface KockaAruhazPrice {
  url: string;
  price: number;
  currency: 'HUF';
}

/** The part of a fetch Response the reader uses (a test passes a fake). */
export interface KockaAruhazResponse {
  status: number;
  text(): Promise<string>;
}

export interface KockaAruhazRequestInit {
  method: 'GET';
  redirect: 'manual';
  signal: AbortSignal;
  headers: Record<string, string>;
}

export type KockaAruhazFetch = (
  url: string,
  init: KockaAruhazRequestInit
) => Promise<KockaAruhazResponse>;

export interface KockaAruhazOptions {
  fetch?: KockaAruhazFetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  pauseMs?: number;
}

/** The shop's search for a set number, the address the source's URL template names. */
export const searchUrl = (setNumber: string): string =>
  `${ORIGIN}/kereses?search_keywords=${encodeURIComponent(setNumber)}`;

const ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  '#39': "'",
  lt: '<',
  gt: '>',
};
const decodeEntities = (text: string): string =>
  text.replace(/&(amp|quot|#39|lt|gt);/g, (_, name: string) => ENTITIES[name]);
const attribute = (tag: string, name: string): string | null =>
  new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1] ?? null;

/** The content of a card's first <meta itemprop="..."> (or the href of its <link>), or null. */
const itemprop = (block: string, prop: string, tag: 'meta' | 'link' = 'meta'): string | null => {
  const found = new RegExp(`<${tag}\\b[^>]*\\bitemprop\\s*=\\s*["']${prop}["'][^>]*>`, 'i').exec(
    block
  )?.[0];
  const value = found ? attribute(found, tag === 'meta' ? 'content' : 'href') : null;
  return value === null ? null : decodeEntities(value).trim();
};

/** The card's brand: the name inside its itemprop="brand" block. */
const brandOf = (block: string): string | null => {
  const m = /<div\b[^>]*\bitemprop\s*=\s*["']brand["'][^>]*>([\s\S]*?)<\/div>/i.exec(block);
  return m ? itemprop(m[1], 'name') : null;
};

/** A product page address on the shop, absolute; null for anything else. */
const productUrl = (href: string | null): string | null => {
  if (!href) return null;
  try {
    // The page's <base href> is the site root, so a card's relative link resolves against it.
    const url = new URL(href, `${ORIGIN}/`);
    return url.origin === ORIGIN && /\.html$/i.test(url.pathname) ? url.href : null;
  } catch {
    return null;
  }
};

const OUT_OF_STOCK = /schema\.org\/(OutOfStock|SoldOut|Discontinued)\b/i;

/**
 * The set's price and product page in a kockaaruhaz.hu search page, read from the cards'
 * microdata; null when no LEGO card in forints has exactly that set number and is in stock. The
 * cheapest wins if the shop lists the set twice.
 */
export function parseSearchPage(html: string, setNumber: string): KockaAruhazPrice | null {
  const set = cleanSetNumber(setNumber);
  if (!set) return null;
  let best: KockaAruhazPrice | null = null;
  const cards = String(html ?? '')
    .split(/<div\s+class\s*=\s*["']product_box["']/i)
    .slice(1);
  for (const card of cards) {
    const product = /\bitemtype\s*=\s*["']https?:\/\/schema\.org\/Product["']/i.exec(card);
    if (!product) continue;
    const data = card.slice(product.index);
    if (itemprop(data, 'mpn') !== set) continue;
    if (!/^LEGO\b/i.test(brandOf(data) ?? '')) continue;
    if (itemprop(data, 'priceCurrency') !== 'HUF') continue;
    if (OUT_OF_STOCK.test(itemprop(data, 'availability') ?? '')) continue;
    const price = Math.round(Number(itemprop(data, 'price')));
    if (!Number.isFinite(price) || price <= 0) continue;
    const url = productUrl(itemprop(data, 'url', 'link'));
    if (!url) continue;
    if (!best || price < best.price) best = { url, price, currency: 'HUF' };
  }
  return best;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A kockaaruhaz.hu reader. fetch, the clock and the pause are given in tests; the app uses one
 * shared reader (lookupKockaAruhaz).
 */
export function createKockaAruhaz({
  fetch: fetchImpl = (url, init) => fetch(url, init),
  now = Date.now,
  sleep = pause,
  pauseMs = PAUSE_MS,
}: KockaAruhazOptions = {}) {
  let lastRequestAt = -Infinity;
  let queue: Promise<unknown> = Promise.resolve();

  /** One GET at a time, pauseMs apart; any answer but a 200 fails the check. */
  const get = (url: string): Promise<string> => {
    const run = queue.then(async () => {
      const wait = lastRequestAt + pauseMs - now();
      if (wait > 0) await sleep(wait);
      lastRequestAt = now();
      const response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          'User-Agent': USER_AGENT,
          Accept: ACCEPT_HTML,
          'Accept-Language': 'hu-HU,hu;q=0.9,en;q=0.8',
        },
      });
      if (response.status !== 200) throw new Error(`kockaaruhaz.hu answered ${response.status}`);
      return response.text();
    });
    queue = run.catch(() => {});
    return run;
  };

  /**
   * The set's price and product page, or null when kockaaruhaz.hu does not list it (in stock).
   * Fails (throws) when the shop cannot be read.
   */
  const lookup = async (setNumber: string): Promise<KockaAruhazPrice | null> => {
    const set = cleanSetNumber(setNumber);
    if (!set) return null;
    return parseSearchPage(await get(searchUrl(set)), set);
  };

  return { lookup };
}

let shared: ReturnType<typeof createKockaAruhaz> | null = null;

/**
 * Looks up one LEGO set on kockaaruhaz.hu with the app's shared reader: null when the shop does
 * not list the set, throws when the shop cannot be read.
 */
export function lookupKockaAruhaz(setNumber: string): Promise<KockaAruhazPrice | null> {
  return (shared ??= createKockaAruhaz()).lookup(setNumber);
}
