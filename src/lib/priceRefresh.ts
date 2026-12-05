import type { LegoSet, MarketPrices, PriceHistory, PriceSource } from '../types';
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
