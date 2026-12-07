// Alza (www.alza.hu), a Hungarian webshop, as a built-in lookup read in a browser (the local
// service's, never the website).
//
// Cloudflare answers a plain HTTP read with a challenge (403, cf-mitigated), and robots.txt
// forbids the shop's search (/search.htm*) and its /api/. The category and product pages are
// allowed, and a real browser window gets them with no captcha. So this never searches: it reads
// the LEGO category listing (https://www.alza.hu/jatekok/lego/18851136.htm, about 930 products, 24
// to a page, the pager's own "next" link followed one page at a time, 1.5 s apart) once, keeps the
// cards by set number, and answers every set of a batch from that. The index is kept for a while,
// so a card's refresh a few minutes after a run reads no page again.
//
// A card (div.box.browsingitem) carries data-code="LO<set number>", the product link and name
// (a.name), the current price with VAT in forints (the primary price value, a sale price when
// the card shows one) and the stock line (span.avlVal, "Raktáron ..." when it can be bought).
// Only the price and the product link are kept: the shop's pictures and texts are its own.
//
// A set counts only when the card's code is exactly LO<set number>, or, for a card without such
// a code, the set number stands alone in a LEGO card's name; a set the shop does not list, or has
// not in stock, gets no price. A page that is not a listing (a challenge, an error page) refuses
// the whole read: a partial index is never used, so a set is never missed because a page failed.

import { cleanSetNumber } from './kocka.js';

export const ALZA_ORIGIN = 'https://www.alza.hu';
/** The LEGO category's first listing page. */
export const ALZA_LISTING_URL = `${ALZA_ORIGIN}/jatekok/lego/18851136.htm`;

const PAUSE_MS = 1_500;
// The shop lists about 930 LEGO products, 24 a page; the cap stops a pager that never ends.
const MAX_PAGES = 80;
// How long a read listing answers lookups (a batch of sets, or a card refreshed soon after).
const INDEX_TTL_MS = 30 * 60 * 1000;
// A refused or failed read is not asked again for this long.
const REFUSED_BACKOFF_MS = 15 * 60 * 1000;

/** A set's price on alza.hu, in forints with VAT, with the product page it was read from. */
export interface AlzaPrice {
  url: string;
  price: number;
  currency: 'HUF';
  /** The price before a discount, when the card shows one. */
  listPrice?: number;
}

/** One product card of a listing page. */
export interface AlzaCard {
  /** The shop's product code (data-code), LO<set number> for a LEGO set. */
  code: string;
  name: string;
  url: string;
  price: number;
  listPrice?: number;
  inStock: boolean;
}

export interface AlzaListingPage {
  cards: AlzaCard[];
  /** The pager's next page, absolute, or null on the last page. */
  next: string | null;
}

/** The page was not the shop's listing: its challenge, an error page, or a changed layout. */
export class AlzaRefused extends Error {}

const ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  '#39': "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
  reg: '',
};
const decodeEntities = (text: string): string =>
  text
    .replace(/&(amp|quot|#39|lt|gt|nbsp|reg);/g, (_, name: string) => ENTITIES[name])
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/[  ]/g, ' ');
const plainText = (html: string): string =>
  decodeEntities(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

/** A price text ("19 030 Ft", with spaces or non-breaking spaces) in whole forints, or null. */
export function parseForints(text: string | null | undefined): number | null {
  if (!text) return null;
  const m = /(\d[\d\s.]*)\s*Ft\b/i.exec(plainText(text));
  if (!m) return null;
  const digits = m[1].replace(/[\s.]/g, '');
  const value = Number(digits);
  return digits && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** A product page address on the shop, absolute; null for anything else. */
const productUrl = (href: string | null, base: string): string | null => {
  if (!href) return null;
  try {
    const url = new URL(decodeEntities(href), base);
    return url.origin === ALZA_ORIGIN && /\.htm$/i.test(url.pathname)
      ? url.origin + url.pathname
      : null;
  } catch {
    return null;
  }
};

const spanText = (block: string, marker: string): string | null => {
  const m = new RegExp(`<span\\b[^>]*\\b${marker}\\b[^>]*>([\\s\\S]*?)</span>`, 'i').exec(block);
  return m ? plainText(m[1]) : null;
};

const IN_STOCK = /^Rakt[aá]ron\b/i;

/**
 * The cards and the next page of an alza.hu listing page. Throws AlzaRefused when the page has
 * no listing at all (a page with the listing and no cards is an empty category, not a refusal).
 */
export function parseListingPage(
  html: string,
  pageUrl: string = ALZA_LISTING_URL
): AlzaListingPage {
  const source = String(html ?? '');
  const parts = source.split(/<div\s+class\s*=\s*["']box browsingitem\b/i);
  const listed = /\bid\s*=\s*["']lblNumberItem["']/.test(source) || parts.length > 1;
  if (!listed) throw new AlzaRefused('alza.hu did not answer with its product listing');
  const cards: AlzaCard[] = [];
  for (const part of parts.slice(1)) {
    const code = /\bdata-code\s*=\s*["']([^"']*)["']/i.exec(part)?.[1]?.trim() ?? '';
    const link = /<a\b[^>]*\bclass\s*=\s*["'][^"']*\bname\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i.exec(
      part
    );
    const href = link ? (/\bhref\s*=\s*["']([^"']*)["']/i.exec(link[0])?.[1] ?? null) : null;
    const url = productUrl(href, pageUrl);
    const name = link ? plainText(link[1]) : '';
    const price = parseForints(spanText(part, 'js-price-box__primary-price__value'));
    if (!code || !url || !name || price === null) continue;
    const listPrice = parseForints(spanText(part, 'js-compare-price'));
    const stock = spanText(part, 'avlVal') ?? '';
    cards.push({
      code,
      name,
      url,
      price,
      ...(listPrice !== null && listPrice > price ? { listPrice } : {}),
      inStock: IN_STOCK.test(stock),
    });
  }
  // The pager's own link: a class token "next" exactly, not a slider's "swiper-button-next".
  const nextTag = /<a\b[^>]*\bclass\s*=\s*["'](?:[^"']*\s)?next(?:\s[^"']*)?["'][^>]*>/i.exec(
    source
  )?.[0];
  const nextHref = nextTag ? (/\bhref\s*=\s*["']([^"']*)["']/i.exec(nextTag)?.[1] ?? null) : null;
  let next: string | null = null;
  if (nextHref) {
    try {
      const url = new URL(decodeEntities(nextHref), pageUrl);
      if (url.origin === ALZA_ORIGIN && url.pathname.startsWith('/jatekok/lego/'))
        next = url.origin + url.pathname;
    } catch {
      /* no next page */
    }
  }
  return { cards, next };
}

const isLego = (card: AlzaCard): boolean => /^LEGO\b/i.test(card.name) || /^LO\d/i.test(card.code);

/** The set number a card names: its LO<number> code, else a number standing alone in its name. */
const namesSet = (card: AlzaCard, set: string): boolean => {
  if (/^LO\d/i.test(card.code)) return card.code.toUpperCase() === `LO${set}`;
  return new RegExp(`(^|[^\\d])${set}(?!\\d)`).test(card.name);
};

/**
 * The set's price and product page among a listing's cards: the cheapest LEGO card in stock
 * whose code or name is exactly that set number; null when there is none.
 */
export function pickAlzaCard(cards: readonly AlzaCard[], setNumber: string): AlzaPrice | null {
  const set = cleanSetNumber(setNumber);
  if (!set) return null;
  let best: AlzaCard | null = null;
  for (const card of cards) {
    if (!isLego(card) || !card.inStock || !namesSet(card, set)) continue;
    if (!best || card.price < best.price) best = card;
  }
  return best
    ? {
        url: best.url,
        price: best.price,
        currency: 'HUF',
        ...(best.listPrice ? { listPrice: best.listPrice } : {}),
      }
    : null;
}

export interface AlzaOptions {
  /** A page's HTML, read in the browser; null when it could not be read. */
  read: (url: string) => Promise<string | null>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  pauseMs?: number;
  ttlMs?: number;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** An alza.hu reader: the whole listing once, through `read`, then a lookup per set from it. */
export function createAlza(options: AlzaOptions) {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? pause;
  const pauseMs = options.pauseMs ?? PAUSE_MS;
  const ttlMs = options.ttlMs ?? INDEX_TTL_MS;
  let index: { at: number; cards: AlzaCard[] } | null = null;
  let reading: Promise<AlzaCard[]> | null = null;
  let refused: { at: number; error: Error } | null = null;

  const readListing = async (): Promise<AlzaCard[]> => {
    const cards: AlzaCard[] = [];
    const seen = new Set<string>();
    let url: string | null = ALZA_LISTING_URL;
    while (url && !seen.has(url) && seen.size < MAX_PAGES) {
      if (seen.size > 0) await sleep(pauseMs);
      seen.add(url);
      const html = await options.read(url);
      if (html === null) throw new AlzaRefused('alza.hu could not be read');
      const page = parseListingPage(html, url);
      cards.push(...page.cards);
      url = page.next;
    }
    if (cards.length === 0) throw new AlzaRefused('alza.hu listed no products');
    return cards;
  };

  const cardsNow = async (): Promise<AlzaCard[]> => {
    if (index && now() - index.at < ttlMs) return index.cards;
    if (refused && now() - refused.at < REFUSED_BACKOFF_MS) throw refused.error;
    reading ??= readListing()
      .then((cards) => {
        index = { at: now(), cards };
        refused = null;
        return cards;
      })
      .catch((e: unknown) => {
        refused = { at: now(), error: e instanceof Error ? e : new Error(String(e)) };
        throw e;
      })
      .finally(() => {
        reading = null;
      });
    return reading;
  };

  return {
    /** The set's price and product page, null when alza.hu does not list it in stock; throws when it cannot be read. */
    async lookup(setNumber: string): Promise<AlzaPrice | null> {
      const set = cleanSetNumber(setNumber);
      if (!set) return null;
      return pickAlzaCard(await cardsNow(), set);
    },
  };
}
