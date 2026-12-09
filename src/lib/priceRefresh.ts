import type { LegoSet, MarketPrices, PriceHistory, PriceSource } from '../types';
import type { RefreshKind } from './desktopWorker';
import { keepDesktopOnlyQuotes, priceHistoryColumns } from './prices';
import { identityFromQuotes } from './setIdentity';

/**
 * What one set's market prices write after a refresh: the set's own fields and
 * its price-history row. Shared by the page's refresh (App.tsx) and the local
 * service's 04:00 run (service/refresh.ts), so both write the same document.
 * The row has both columns per source: '<id>Price' in the source's currency
 * and '<id>PriceHuf', the only one comparable across sources, plus a pair of
 * its own for a live Clubcard price (priceHistoryColumns).
 *
 * `previous` is the set's stored prices, given by a refresh that cannot read a
 * desktop-only shop (Tesco): its last quote is kept in the stored prices
 * (keepDesktopOnlyQuotes) but is no new reading, so the history row holds only
 * what this refresh found.
 */
export function priceRefreshWrites(
  set: Pick<LegoSet, 'name' | 'setNumber' | 'productImage'>,
  marketPrices: MarketPrices,
  priceSources: PriceSource[],
  today: string,
  now = Date.now(),
  previous?: MarketPrices
): { setUpdate: Partial<LegoSet>; historyEntry: PriceHistory } {
  const setUpdate: Partial<LegoSet> = {
    marketPrices: previous
      ? keepDesktopOnlyQuotes(previous, marketPrices, priceSources)
      : marketPrices,
    lastPricesRefreshTime: now,
    // Name and image from a shop listing, only where the set still has none
    // (e.g. promotional items like 633412).
    ...identityFromQuotes(set, marketPrices, priceSources),
  };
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
