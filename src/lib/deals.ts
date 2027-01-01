import type { LegoSet, PriceSource } from '../types';
import { getLowestPrices } from './prices';

// LT.DEALS: the Deals view (the user's pick A from docs/proposals/themes-deals/).
// A planned set is a deal when its lowest tracked price (a live Clubcard price
// included, the same "best price" as the card's) is at least its percentage
// below its lego.com price. The percentage is the set's own when it has one,
// else the account's global one. Pure: the page and the specs share it.

/** The global percentage a new account starts with (the user's answer 8). */
export const DEFAULT_DEAL_THRESHOLD = 20;
export const DEAL_THRESHOLD_MIN = 1;
export const DEAL_THRESHOLD_MAX = 90;
/** The "Close, not yet" list holds this many near misses at most. */
export const NEAR_MISSES_SHOWN = 4;

/** A whole percentage from 1 to 90; anything that is not a number gives `fallback`. */
export function clampThreshold(value: unknown, fallback: number = DEFAULT_DEAL_THRESHOLD): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n) || (typeof value === 'string' && value.trim() === '')) return fallback;
  return Math.min(DEAL_THRESHOLD_MAX, Math.max(DEAL_THRESHOLD_MIN, Math.round(n)));
}

/** A stored percentage the rules accept: a whole number from 1 to 90. */
export const isValidThreshold = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= DEAL_THRESHOLD_MIN &&
  value <= DEAL_THRESHOLD_MAX;

/**
 * The number in what was typed, as a phone keyboard may leave it (LT.DEAL-SAVE-PHONE): "35",
 * " 35 ", "35%", "35 %", and a decimal with a comma ("12,5") or a point. Null for anything
 * else, including an unfinished "12," and an empty field. Not range-checked: see
 * `parseTypedThreshold` and `clampThreshold`.
 */
export function typedNumber(text: string): number | null {
  const cleaned = text.replace(/[%\s]/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** A typed percentage that counts at once: a number that rounds to a whole 1 to 90, else null. */
export function parseTypedThreshold(text: string): number | null {
  const n = typedNumber(text);
  if (n === null) return null;
  const whole = Math.round(n);
  return isValidThreshold(whole) ? whole : null;
}

/** The set's own percentage, or null when it follows the global one. */
export const ownThreshold = (set: Pick<LegoSet, 'dealThreshold'>): number | null =>
  isValidThreshold(set.dealThreshold) ? set.dealThreshold : null;

/** The percentage that applies to the set: its own, else the global one. */
export const thresholdOf = (set: Pick<LegoSet, 'dealThreshold'>, global: number): number =>
  ownThreshold(set) ?? clampThreshold(global);

/** How far below the lego.com price `priceHuf` is, in percent (negative when above). */
export function discountPct(legoPriceHuf: number, priceHuf: number): number {
  if (!(legoPriceHuf > 0)) return 0;
  return ((legoPriceHuf - priceHuf) / legoPriceHuf) * 100;
}

/**
 * The comparison every deal mark makes, the card's green tile included: at
 * least the percentage below lego.com. Rounded to a hundredth first, so a
 * price exactly 20% below is not missed by a floating-point hair.
 */
export const meetsThreshold = (discount: number, threshold: number): boolean =>
  discount > 0 && Math.round(discount * 100) / 100 >= threshold;

/** A planned set that has both prices, with its discount and the percentage it needs. */
export interface DealInfo {
  set: LegoSet;
  /** Percent below lego.com, unrounded. */
  discount: number;
  /** The deal price: the lowest tracked source's (a live Clubcard price counts). */
  priceHuf: number;
  sourceName: string;
  url: string;
  clubcard: boolean;
  threshold: number;
  /** The set has its own percentage. */
  own: boolean;
  deal: boolean;
}

/**
 * The set's discount against lego.com and whether it is a deal; null when it
 * has no lego.com price or no tracked price (such sets are counted, not shown).
 */
export function dealInfo(
  set: LegoSet,
  priceSources: PriceSource[],
  global: number,
  now: number = Date.now()
): DealInfo | null {
  if (!(set.legoPriceHuf > 0)) return null;
  const [lowest] = getLowestPrices(set, priceSources, 'HUF', null, 1, now);
  if (!lowest) return null;
  const discount = discountPct(set.legoPriceHuf, lowest.costValueHuf);
  const threshold = thresholdOf(set, global);
  return {
    set,
    discount,
    priceHuf: lowest.costValueHuf,
    sourceName: lowest.sourceName,
    url: lowest.url,
    clubcard: Boolean(lowest.clubcard),
    threshold,
    own: ownThreshold(set) !== null,
    deal: meetsThreshold(discount, threshold),
  };
}

/** A purchased set's saving against lego.com (no alerts, the user's answer 2). */
export interface SavingInfo {
  set: LegoSet;
  /** Per set, in forints: lego.com less what was paid (negative when it cost more). */
  savedHuf: number;
  /** savedHuf times the quantity bought. */
  savedTotalHuf: number;
  discount: number;
}

export function savingInfo(set: LegoSet): SavingInfo | null {
  if (set.status !== 'ordered' || !(set.legoPriceHuf > 0)) return null;
  if (typeof set.orderedPriceHuf !== 'number' || !(set.orderedPriceHuf > 0)) return null;
  const savedHuf = set.legoPriceHuf - set.orderedPriceHuf;
  return {
    set,
    savedHuf,
    savedTotalHuf: savedHuf * (set.quantity || 1),
    discount: discountPct(set.legoPriceHuf, set.orderedPriceHuf),
  };
}

const time = (iso: string | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
};

/**
 * The Deals list's order (LT.DEALS.PRICE-ORDER): the lowest deal price first and
 * the rest in ascending order, by `priceHuf` (the lowest tracked source's, a live
 * Clubcard price counts). Equal prices keep a fixed order: the bigger discount,
 * then the set number. The user changed it on 1 Jan 2027 ("lego tracker deals
 * should show the lowest price at the first, and the rest in ascending order");
 * it replaces his earlier answer 11 ("newest deal first", with "also consider
 * priority"), so neither when a set became a deal nor its priority orders the
 * list any more.
 */
export const compareDeals = (a: DealInfo, b: DealInfo): number =>
  a.priceHuf - b.priceHuf ||
  b.discount - a.discount ||
  a.set.setNumber.localeCompare(b.set.setNumber);

export interface DealLists {
  /** Planned deals, the lowest price first and the rest ascending (`compareDeals`). */
  deals: DealInfo[];
  /** Planned sets under their percentage but below lego.com, nearest first. */
  near: DealInfo[];
  /** Planned sets looked at (with or without prices). */
  planned: number;
  /** Planned sets left out: no lego.com price. */
  noLegoPrice: number;
  /** Planned sets left out: a lego.com price but no tracked price. */
  noTrackedPrice: number;
  /** The biggest discount among the deals, or null when there is none. */
  best: number | null;
  /** Purchased sets with both prices, newest purchase first. */
  purchased: SavingInfo[];
  /** Purchased sets left out: no lego.com price or no paid price. */
  purchasedLeftOut: number;
  /** All purchased sets' savings together (quantities counted). */
  savedTotalHuf: number;
}

/** Everything the Deals view shows, from the sets as loaded (no extra read). */
export function dealLists(
  sets: readonly LegoSet[],
  priceSources: PriceSource[],
  global: number,
  now: number = Date.now()
): DealLists {
  const deals: DealInfo[] = [];
  const near: DealInfo[] = [];
  const purchased: SavingInfo[] = [];
  let planned = 0;
  let noLegoPrice = 0;
  let noTrackedPrice = 0;
  let purchasedLeftOut = 0;
  for (const set of sets) {
    if (set.status === 'ordered') {
      const saving = savingInfo(set);
      if (saving) purchased.push(saving);
      else purchasedLeftOut++;
      continue;
    }
    planned++;
    if (!(set.legoPriceHuf > 0)) {
      noLegoPrice++;
      continue;
    }
    const info = dealInfo(set, priceSources, global, now);
    if (!info) noTrackedPrice++;
    else if (info.deal) deals.push(info);
    else if (info.discount > 0) near.push(info);
  }
  deals.sort(compareDeals);
  near.sort((a, b) => a.threshold - a.discount - (b.threshold - b.discount));
  purchased.sort(
    (a, b) =>
      time(b.set.orderedDate ?? b.set.addedAt ?? b.set.createdAt) -
      time(a.set.orderedDate ?? a.set.addedAt ?? a.set.createdAt)
  );
  return {
    deals,
    near: near.slice(0, NEAR_MISSES_SHOWN),
    planned,
    noLegoPrice,
    noTrackedPrice,
    best: deals.length ? Math.max(...deals.map((d) => d.discount)) : null,
    purchased,
    purchasedLeftOut,
    savedTotalHuf: purchased.reduce((sum, p) => sum + p.savedTotalHuf, 0),
  };
}

/** How many planned sets are deals now (the header button's count). */
export const countDeals = (
  sets: readonly LegoSet[],
  priceSources: PriceSource[],
  global: number,
  now: number = Date.now()
): number =>
  sets.filter((s) => s.status === 'planned' && dealInfo(s, priceSources, global, now)?.deal).length;

/** "-23.1%" for the flags and lists: one decimal, a plain hyphen. */
export const pctLabel = (discount: number): string => `-${discount.toFixed(1)}%`;

/**
 * The note under the deals about the sets that could not be compared, or ''
 * when every planned set has both prices.
 */
export function leftOutNote(lists: Pick<DealLists, 'noLegoPrice' | 'noTrackedPrice'>): string {
  const parts: string[] = [];
  if (lists.noLegoPrice)
    parts.push(
      `${lists.noLegoPrice} planned ${lists.noLegoPrice === 1 ? 'set has' : 'sets have'} no lego.com price`
    );
  if (lists.noTrackedPrice)
    parts.push(
      `${lists.noTrackedPrice} ${lists.noTrackedPrice === 1 ? 'has' : 'have'} no tracked price yet`
    );
  return parts.length ? `Left out: ${parts.join(', ')}.` : '';
}

/**
 * The deal dialog's live sentence for a planned set: where its price stands now
 * and whether it shows in Deals at the percentage being chosen (`own`, or null
 * for the global one). `deal` is true when it would show.
 */
export function dealHint(
  set: LegoSet,
  priceSources: PriceSource[],
  global: number,
  own: number | null,
  now: number = Date.now()
): { text: string; deal: boolean } {
  const preview: LegoSet = { ...set, dealThreshold: own === null ? null : clampThreshold(own) };
  const threshold = thresholdOf(preview, global);
  const unchanged = 'The global percentage is not changed.';
  if (!(set.legoPriceHuf > 0))
    return {
      text: `No lego.com price yet, so this set is left out of Deals. ${unchanged}`,
      deal: false,
    };
  const info = dealInfo(preview, priceSources, global, now);
  if (!info)
    return {
      text: `No tracked price yet, so this set is left out of Deals. ${unchanged}`,
      deal: false,
    };
  const where =
    info.discount > 0
      ? `Now ${info.discount.toFixed(1)}% below lego.com.`
      : info.discount < 0
        ? `Now ${(-info.discount).toFixed(1)}% above lego.com.`
        : 'Now at the lego.com price.';
  return {
    text: `${where} At ${threshold}% this set ${info.deal ? 'shows in Deals' : 'stays out of Deals'}. ${unchanged}`,
    deal: info.deal,
  };
}

/**
 * The write for a set's own percentage: `{ dealThreshold: n }` to set one,
 * `{ dealThreshold: null }` to follow the global one again, null when nothing
 * would change (the set document is not rewritten then).
 */
export function dealThresholdUpdate(
  set: Pick<LegoSet, 'dealThreshold'>,
  next: number | null
): Pick<LegoSet, 'dealThreshold'> | null {
  const current = ownThreshold(set);
  if (next === null) {
    return current === null && (set.dealThreshold === undefined || set.dealThreshold === null)
      ? null
      : { dealThreshold: null };
  }
  const value = clampThreshold(next);
  return value === current ? null : { dealThreshold: value };
}
