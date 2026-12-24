import {
  isPriceQuote,
  type LegoSet,
  type MarketPrices,
  type PriceHistory,
  type PriceQuote,
  type PriceSource,
} from '../types';
import type { RefreshKind } from './desktopWorker';
import { keepDesktopOnlyQuotes, priceHistoryColumns } from './prices';
import { identityFromQuotes } from './setIdentity';

/**
 * How far a quote's derived amount may move, relative, before it counts as a
 * changed price. A quote holds the price in the source's own currency and in
 * forints; only one of the two is the shop's figure and the other follows the
 * exchange rate (a Gemini EUR price keeps `price` and moves `priceHuf`, BrickLink
 * keeps `priceHuf` and moves `price`, a forint shop keeps both). That drift
 * alone is no reason to write the set document, and the stored amount stays
 * within this bound of the real one because every run compares with the stored
 * quote, not with the day before.
 */
export const DERIVED_DRIFT = 0.01;

const withinDrift = (a: number, b: number): boolean =>
  Math.abs(a - b) <= DERIVED_DRIFT * Math.max(Math.abs(a), Math.abs(b));

// A field the document does not hold and one it holds as null are the same thing.
const differs = (x: unknown, y: unknown): boolean => (x ?? null) !== (y ?? null);

/** Whether two quotes of one source show the same thing to the user (see DERIVED_DRIFT). */
function sameQuote(a: PriceQuote, b: PriceQuote): boolean {
  if (differs(a.store, b.store) || differs(a.url, b.url)) return false;
  if (differs(a.title, b.title) || differs(a.image, b.image)) return false;
  if (
    differs(a.clubcardPrice, b.clubcardPrice) ||
    differs(a.clubcardPriceHuf, b.clubcardPriceHuf) ||
    differs(a.clubcardUntil, b.clubcardUntil)
  )
    return false;
  const priceMoved = a.price !== b.price;
  const hufMoved = a.priceHuf !== b.priceHuf;
  // Both moved: the shop's price changed, whatever the rate did.
  if (priceMoved && hufMoved) return false;
  if (priceMoved) return withinDrift(a.price, b.price);
  if (hufMoved) return withinDrift(a.priceHuf, b.priceHuf);
  return true;
}

/**
 * Whether the prices to store differ from the stored ones in something a set
 * shows: a source's quote added or removed, the error flag, or a quote's price,
 * shop, link, title, image or Clubcard offer. What does not count: the top-level
 * `exchangeRate` and every quote's `priceEur`, which move every day without any
 * shop changing a price, and the derived amount of a quote moving within
 * DERIVED_DRIFT. Nothing stored (a set never priced) is a change.
 */
export function marketPricesDiffer(stored: MarketPrices | undefined, next: MarketPrices): boolean {
  if (!stored) return true;
  if ((stored.error === true) !== (next.error === true)) return true;
  const quotes = (prices: MarketPrices) =>
    Object.entries(prices).filter((entry): entry is [string, PriceQuote] => isPriceQuote(entry[1]));
  const before = new Map(quotes(stored));
  const after = quotes(next);
  if (before.size !== after.length) return true;
  return after.some(([id, quote]) => {
    const old = before.get(id);
    return !old || !sameQuote(old, quote);
  });
}

export interface PriceRefreshOptions {
  /**
   * Write `lastPricesRefreshTime` even when the prices did not change, so that
   * the readers of "when was the last run" (the storage line, the price-drop
   * marks) stay current. A run asks for it on one set, its first.
   */
  stamp?: boolean;
}

/**
 * What one set's market prices write after a refresh: the set's own fields and
 * its price-history row. Shared by the page's refresh (App.tsx) and the local
 * service's 04:00 run (service/refresh.ts), so both write the same document.
 * The row has both columns per source: '<id>Price' in the source's currency
 * and '<id>PriceHuf', the only one comparable across sources, plus a pair of
 * its own for a live Clubcard price (priceHistoryColumns).
 *
 * The history row is always returned: it is the chart's reading for the day.
 * The set's own update is null when nothing the set shows differs from its
 * stored `marketPrices` (marketPricesDiffer) and no name or image is to be
 * filled in, so an unchanged set costs one write, not two (LT.FIRESTORE-QUOTA.FIX-6),
 * and no client reads it again. With `options.stamp` an unchanged set still
 * gets `{ lastPricesRefreshTime: now }` alone. A changed set gets the whole
 * update, as before.
 *
 * `previous` is the set's stored prices, given by a refresh that cannot read a
 * desktop-only shop (Tesco): its last quote is kept in the stored prices
 * (keepDesktopOnlyQuotes) but is no new reading, so the history row holds only
 * what this refresh found. The stored prices to compare with are the set's own
 * `marketPrices`.
 */
export function priceRefreshWrites(
  set: Pick<LegoSet, 'name' | 'setNumber' | 'productImage' | 'marketPrices'>,
  marketPrices: MarketPrices,
  priceSources: PriceSource[],
  today: string,
  now = Date.now(),
  previous?: MarketPrices,
  options: PriceRefreshOptions = {}
): { setUpdate: Partial<LegoSet> | null; historyEntry: PriceHistory } {
  const toStore = previous
    ? keepDesktopOnlyQuotes(previous, marketPrices, priceSources)
    : marketPrices;
  // Name and image from a shop listing, only where the set still has none
  // (e.g. promotional items like 633412).
  const identity = identityFromQuotes(set, marketPrices, priceSources);
  const changed = Object.keys(identity).length > 0 || marketPricesDiffer(set.marketPrices, toStore);
  const setUpdate: Partial<LegoSet> | null = changed
    ? { marketPrices: toStore, lastPricesRefreshTime: now, ...identity }
    : options.stamp
      ? { lastPricesRefreshTime: now }
      : null;
  const historyEntry: PriceHistory = {
    date: today,
    exchangeRate: marketPrices.exchangeRate ?? 0,
    ...priceHistoryColumns(marketPrices, priceSources, now),
  };
  return { setUpdate, historyEntry };
}

/**
 * Whether a set's market price is worth reading. A purchased set (status
 * 'ordered') is not: the price-drop alerts ignore it (priceDrops.ts), so the
 * browser time on the PC and the Gemini quota on the web would be wasted. A
 * set with no status counts as planned. Its stored price history stays as it
 * is, and its details refresh (LEGO info, image) is not part of this rule.
 * The one rule behind every price run: the local service's daily, manual and
 * request runs (service/refresh.ts) and the page's refresh (App.tsx).
 */
export const needsPriceRefresh = (set: { status?: LegoSet['status'] }): boolean =>
  set.status !== 'ordered';

/** The sets whose market price a refresh reads, in the order given. */
export const setsToPrice = <T extends { status?: LegoSet['status'] }>(sets: T[]): T[] =>
  sets.filter(needsPriceRefresh);

/**
 * What the page's batch refresh covers (App.tsx `handleBatchRefresh`): Update All
 * runs the details phase over every target and the price phase over the planned
 * ones; the refresh strip's Refresh now (LT.REFRESH-STRIP.429) is `pricesOnly`,
 * which has no details phase, and a run with nothing to read does not start.
 * `delegated` is the sets a hand-off to a PC names: the planned ones for a
 * prices-only run, every target otherwise (the 'all' kind keeps purchased sets
 * for the details phase).
 */
export const batchRefreshPlan = <T extends { status?: LegoSet['status'] }>(
  targets: T[],
  pricesOnly: boolean
): { priceTargets: T[]; detailTargets: T[]; delegated: T[]; runnable: boolean } => {
  const priceTargets = setsToPrice(targets);
  const delegated = pricesOnly ? priceTargets : targets;
  return {
    priceTargets,
    detailTargets: pricesOnly ? [] : targets,
    delegated,
    runnable: delegated.length > 0,
  };
};

/** The 04:00 run: the planned sets of the whole account, whatever view is open. */
export const dailyTargets = <T extends { status?: LegoSet['status'] }>(sets: T[]): T[] =>
  setsToPrice(sets);

/**
 * The sets a refresh request names (the website's hand-off, a daily request),
 * in the account's order, ids the account does not hold dropped. A 'prices'
 * request loses its purchased sets; a 'details' or 'all' request keeps them,
 * since their details still refresh (their price is left out later, by
 * setsToPrice, in the price phase).
 */
export const requestTargets = <T extends { id: string; status?: LegoSet['status'] }>(
  kind: RefreshKind,
  sets: T[],
  setIds: string[]
): T[] => {
  const named = new Set(setIds);
  const targets = sets.filter((s) => named.has(s.id));
  return kind === 'prices' ? setsToPrice(targets) : targets;
};
