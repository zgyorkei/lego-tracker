import {
  isPriceQuote,
  type LegoSet,
  type MarketPrices,
  type PriceHistory,
  type PriceSource,
} from '../types';
import { identityFromQuotes } from './setIdentity';

/**
 * What one set's market prices write after a refresh: the set's own fields and
 * its price-history row. Shared by the page's refresh (App.tsx) and the local
 * service's 04:00 run (service/refresh.ts), so both write the same document.
 * The row has both columns per source: '<id>Price' in the source's currency
 * and '<id>PriceHuf', the only one comparable across sources.
 */
export function priceRefreshWrites(
  set: Pick<LegoSet, 'name' | 'setNumber' | 'productImage'>,
  marketPrices: MarketPrices,
  priceSources: PriceSource[],
  today: string,
  now = Date.now()
): { setUpdate: Partial<LegoSet>; historyEntry: PriceHistory } {
  const setUpdate: Partial<LegoSet> = {
    marketPrices,
    lastPricesRefreshTime: now,
    // Name and image from a shop listing, only where the set still has none
    // (e.g. promotional items like 633412).
    ...identityFromQuotes(set, marketPrices, priceSources),
  };
  const historyEntry: PriceHistory = {
    date: today,
    exchangeRate: marketPrices.exchangeRate ?? 0,
  };
  for (const s of priceSources) {
    const quote = marketPrices[s.id];
    if (isPriceQuote(quote)) {
      historyEntry[`${s.id}Price`] = quote.price;
      historyEntry[`${s.id}PriceHuf`] = quote.priceHuf;
    }
  }
  return { setUpdate, historyEntry };
}
