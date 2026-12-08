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
// A set found there is remembered by its product page (an AlzaMemory, a file in the service's
// data folder, so it survives a restart). Once the index has lapsed, a remembered set reads that
// one product page (the same paced, serialized read as the listing) instead of walking the whole
// listing again (about 5 minutes): the price comes from the page's price box, checked against its
// schema.org Product block, and only while the page still shows exactly that set, new, in stock.
// A page that shows another product, an opened box, a sold out or pre-order set drops the id and
// the set is looked up in the listing again.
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

/** The page was not the shop's page: its challenge, an error page, or a changed layout. */
export class AlzaRefused extends Error {}

/**
 * Where a set's product page is kept between lookups (by clean set number). It is a convenience:
 * a failing memory never fails a lookup.
 */
export interface AlzaMemory {
  get(setNumber: string): string | null;
  remember(setNumber: string, url: string): void;
  forget(setNumber: string): void;
}

/** How many sets a memory keeps; the oldest is dropped first. */
export const ALZA_MEMORY_CAP = 1000;

/** The default memory: in this process only (the service gives one that is kept in a file). */
export function createAlzaMemory(): AlzaMemory {
  const products = new Map<string, string>();
  return {
    get: (setNumber) => products.get(setNumber) ?? null,
    remember(setNumber, url) {
      if (products.get(setNumber) === url) return;
      products.delete(setNumber);
      products.set(setNumber, url);
      while (products.size > ALZA_MEMORY_CAP) {
        const oldest = products.keys().next().value;
        if (oldest === undefined) break;
        products.delete(oldest);
      }
    },
    forget(setNumber) {
      products.delete(setNumber);
    },
  };
}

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
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)));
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

/** A product page address on the shop (absolute or not), as it is kept; null for anything else. */
export const alzaProductUrl = (href: string | null): string | null => productUrl(href, ALZA_ORIGIN);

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

/** The set number a product names: its LO<number> code, else a number standing alone in its name. */
const namesSetBy = (code: string | null, name: string | null, set: string): boolean => {
  if (code && /^LO\d/i.test(code)) return code.toUpperCase() === `LO${set}`;
  return name !== null && new RegExp(`(^|[^\\d])${set}(?!\\d)`).test(name);
};
const namesSet = (card: AlzaCard, set: string): boolean => namesSetBy(card.code, card.name, set);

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

/** What a product page says: each part is null when the page does not show it. */
export interface AlzaProductPage {
  /** The Product block's sku: LO<set number> for a new set, LO<set number>_openbox for an opened one. */
  sku: string | null;
  name: string | null;
  /** The Offer's itemCondition, without its address ("NewCondition", "UsedCondition"). */
  condition: string | null;
  /** The Offer's availability, without its address ("InStock", "Discontinued", "PreOrder"). */
  availability: string | null;
  /** The Offer's price and currency, from the Product block. */
  jsonPrice: number | null;
  jsonCurrency: string | null;
  /** The main price box: the current price with VAT in forints, and the price before a discount. */
  price: number | null;
  listPrice: number | null;
  /** The sticky header's stock line ("Raktáron" when it can be bought). */
  stock: string | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The objects of the page's application/ld+json scripts, arrays and @graph lists flattened. */
const jsonLdNodes = (html: string): Record<string, unknown>[] => {
  const nodes: Record<string, unknown>[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!isObject(value)) return;
    nodes.push(value);
    visit(value['@graph']);
  };
  const scripts =
    /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(scripts)) {
    try {
      visit(JSON.parse(m[1]));
    } catch {
      /* a block that is not JSON says nothing */
    }
  }
  return nodes;
};

const isProductNode = (node: Record<string, unknown>): boolean => {
  const type = node['@type'];
  return Array.isArray(type) ? type.includes('Product') : type === 'Product';
};

const isAlzaNode = (node: Record<string, unknown>): boolean =>
  [node['@id'], node.url].some(
    (value) => typeof value === 'string' && value.startsWith(`${ALZA_ORIGIN}/`)
  );

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;
/** The last part of a schema.org address ("https://schema.org/NewCondition" gives "NewCondition"). */
const schemaName = (value: unknown): string | null => text(value)?.split('/').pop() || null;
const amount = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** The inside of the <div> that opens at `start`, up to its own closing tag; null when unbalanced. */
const divBlock = (html: string, start: number): string | null => {
  const tags = /<(\/?)div\b[^>]*>/gi;
  tags.lastIndex = start;
  let depth = 0;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    depth += tag[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, tag.index);
  }
  return null;
};

const PRICE_BOX = /<div\b[^>]*\bdata-testid\s*=\s*["']price-primary["'][^>]*>/i;
// The sticky header's class may be followed by more (it has carried contenteditable attributes).
const STICKY_BOX = /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bstickyTabsCommodity[^"']*["'][^>]*>/i;

/**
 * What an alza.hu product page says about its product. Throws AlzaRefused unless the page is
 * positively one of the shop's (a Product block, a block naming the shop's own address, or its
 * main price box): a challenge or an error page, which may name the host in its text, is not.
 */
export function parseProductPage(html: string): AlzaProductPage {
  const source = String(html ?? '');
  const nodes = jsonLdNodes(source);
  const product = nodes.find(isProductNode) ?? null;
  const priceStart = PRICE_BOX.exec(source)?.index ?? -1;
  if (!product && !nodes.some(isAlzaNode) && priceStart < 0)
    throw new AlzaRefused('alza.hu did not answer with one of its pages');

  const offers = product?.offers;
  const offer = Array.isArray(offers) ? offers.find(isObject) : isObject(offers) ? offers : null;
  const priceBox = priceStart >= 0 ? divBlock(source, priceStart) : null;
  const stickyStart = STICKY_BOX.exec(source)?.index ?? -1;
  const sticky = stickyStart >= 0 ? divBlock(source, stickyStart) : null;
  const listPrice = priceBox ? parseForints(spanText(priceBox, 'js-compare-price')) : null;
  return {
    sku: text(product?.sku),
    name: text(product?.name),
    condition: schemaName(offer?.itemCondition),
    availability: schemaName(offer?.availability),
    jsonPrice: amount(offer?.price),
    jsonCurrency: text(offer?.priceCurrency),
    price: priceBox ? parseForints(spanText(priceBox, 'js-price-box__primary-price__value')) : null,
    listPrice,
    stock: sticky ? spanText(sticky, 'stcStock') : null,
  };
}

/**
 * The set's price from its product page: the price box's current price (a sale price when the
 * page shows one), only when the page is that set (its sku exactly LO<set number>, else a LEGO
 * name with the number standing alone), new, in stock ("Raktáron" and a buyable availability, in
 * forints), and the price box agrees with the Product block within 1 percent. An opened box
 * (sku LO<set>_openbox, Felbontott), a sold out or pre-order set, another product, or a page
 * that shows no price gives null.
 */
export function priceFromProductPage(
  page: AlzaProductPage,
  setNumber: string,
  url: string
): AlzaPrice | null {
  const set = cleanSetNumber(setNumber);
  if (!set) return null;
  const isThisSet =
    page.sku && /^LO\d/i.test(page.sku)
      ? namesSetBy(page.sku, null, set)
      : page.name !== null && /^LEGO\b/i.test(page.name) && namesSetBy(null, page.name, set);
  if (!isThisSet) return null;
  if (page.condition !== null && page.condition !== 'NewCondition') return null;
  if (page.stock === null || !IN_STOCK.test(page.stock)) return null;
  if (
    page.availability !== null &&
    page.availability !== 'InStock' &&
    page.availability !== 'LimitedAvailability'
  )
    return null;
  if (page.jsonCurrency !== null && page.jsonCurrency !== 'HUF') return null;
  if (page.price === null || page.jsonPrice === null) return null;
  if (Math.abs(page.price - page.jsonPrice) > page.jsonPrice * 0.01) return null;
  return {
    url,
    price: page.price,
    currency: 'HUF',
    ...(page.listPrice !== null && page.listPrice > page.price
      ? { listPrice: page.listPrice }
      : {}),
  };
}

export interface AlzaOptions {
  /** A page's HTML, read in the browser; null when it could not be read. */
  read: (url: string) => Promise<string | null>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  pauseMs?: number;
  ttlMs?: number;
  /** Where found product pages are kept per set; in this process only when not given. */
  memory?: AlzaMemory;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * An alza.hu reader: the whole listing once, through `read`, then a lookup per set from it; a set
 * found there is remembered, and after the index lapses it is read from its own product page.
 */
export function createAlza(options: AlzaOptions) {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? pause;
  const pauseMs = options.pauseMs ?? PAUSE_MS;
  const ttlMs = options.ttlMs ?? INDEX_TTL_MS;
  const memory = options.memory ?? createAlzaMemory();
  let index: { at: number; cards: AlzaCard[] } | null = null;
  let reading: Promise<AlzaCard[]> | null = null;
  let refused: { at: number; error: Error } | null = null;
  let lastAt: number | null = null;
  let queue: Promise<void> = Promise.resolve();

  // The memory is a convenience: whatever it does, a lookup still goes on.
  const recall = (set: string): string | null => {
    try {
      const url = alzaProductUrl(text(memory.get(set)));
      if (!url) memory.forget(set);
      return url;
    } catch {
      return null;
    }
  };
  const remember = (set: string, url: string) => {
    try {
      memory.remember(set, url);
    } catch {
      /* not kept */
    }
  };
  const forget = (set: string) => {
    try {
      memory.forget(set);
    } catch {
      /* not kept */
    }
  };

  // Every page, a listing page or a product page, is read here: one at a time, pauseMs after the
  // last read ended, and none while a refusal is held against the shop.
  const fetchPage = <T>(url: string, parse: (html: string) => T): Promise<T> => {
    const step = async (): Promise<T> => {
      if (refused && now() - refused.at < REFUSED_BACKOFF_MS) throw refused.error;
      try {
        if (lastAt !== null) {
          const wait = pauseMs - (now() - lastAt);
          if (wait > 0) await sleep(wait);
        }
        const html = await options.read(url);
        if (html === null) throw new AlzaRefused('alza.hu could not be read');
        const parsed = parse(html);
        refused = null;
        return parsed;
      } catch (e) {
        refused = { at: now(), error: e instanceof Error ? e : new Error(String(e)) };
        throw e;
      } finally {
        lastAt = now();
      }
    };
    const result = queue.then(step);
    queue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  };

  const readListing = async (): Promise<AlzaCard[]> => {
    const cards: AlzaCard[] = [];
    const seen = new Set<string>();
    let url: string | null = ALZA_LISTING_URL;
    while (url && !seen.has(url) && seen.size < MAX_PAGES) {
      const pageUrl: string = url;
      seen.add(pageUrl);
      const page = await fetchPage(pageUrl, (html) => parseListingPage(html, pageUrl));
      cards.push(...page.cards);
      url = page.next;
    }
    if (cards.length === 0) {
      const error = new AlzaRefused('alza.hu listed no products');
      refused = { at: now(), error };
      throw error;
    }
    return cards;
  };

  const freshCards = (): AlzaCard[] | null =>
    index && now() - index.at < ttlMs ? index.cards : null;

  const cardsNow = async (): Promise<AlzaCard[]> => {
    const fresh = freshCards();
    if (fresh) return fresh;
    reading ??= readListing()
      .then((cards) => {
        index = { at: now(), cards };
        return cards;
      })
      .finally(() => {
        reading = null;
      });
    return reading;
  };

  const fromListing = async (set: string): Promise<AlzaPrice | null> => {
    const found = pickAlzaCard(await cardsNow(), set);
    if (found) remember(set, found.url);
    return found;
  };

  return {
    /**
     * The set's price and product page, null when alza.hu does not list it in stock; throws when it
     * cannot be read. A fresh index answers first; else a remembered product page is read alone
     * (a page that does not show that set in stock drops the id); else the listing is read.
     */
    async lookup(setNumber: string): Promise<AlzaPrice | null> {
      const set = cleanSetNumber(setNumber);
      if (!set) return null;
      const fresh = freshCards();
      if (fresh) {
        const found = pickAlzaCard(fresh, set);
        if (found) remember(set, found.url);
        return found;
      }
      const remembered = recall(set);
      if (remembered) {
        const page = await fetchPage(remembered, parseProductPage);
        const found = priceFromProductPage(page, set, remembered);
        if (found) return found;
        forget(set);
      }
      return fromListing(set);
    },
  };
}
