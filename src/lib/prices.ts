import { LegoSet, MarketPrices, PriceSource, isDesktopOnlySource, isPriceQuote } from '../types';
import { liveClubcard } from '../../lib/priceQuote';
import { formatPrice as formatPriceUtil, ExchangeRates } from './currency';

export interface LowestPrice {
  sourceName: string;
  url: string;
  /** The best price: the Clubcard price while one runs, else the regular one. */
  priceText: string;
  costValueHuf: number;
  /** Set when priceText is a Clubcard price; regularPriceText is then the price without a Clubcard. */
  clubcard?: true;
  regularPriceText?: string;
}

export { liveClubcard };

/**
 * A refresh's price history columns: each source's price in its own currency
 * (<id>Price) and in forints (<id>PriceHuf), plus a live Clubcard price as a
 * pair of its own (<id>ClubcardPrice, <id>ClubcardPriceHuf). Only the HUF
 * columns compare across sources, so every pair is written whole.
 */
export function priceHistoryColumns(
  marketPrices: MarketPrices,
  priceSources: readonly Pick<PriceSource, 'id'>[],
  now: number = Date.now()
): Record<string, number> {
  const columns: Record<string, number> = {};
  for (const s of priceSources) {
    const quote = marketPrices[s.id];
    if (!isPriceQuote(quote)) continue;
    columns[`${s.id}Price`] = quote.price;
    columns[`${s.id}PriceHuf`] = quote.priceHuf;
    const clubcard = liveClubcard(quote, now);
    if (clubcard) {
      columns[`${s.id}ClubcardPrice`] = clubcard.price;
      columns[`${s.id}ClubcardPriceHuf`] = clubcard.priceHuf;
    }
  }
  return columns;
}

/** The lowest price of a history row in forints, Clubcard columns included; null when it has none. */
export function lowestHistoryHuf(
  row: Record<string, unknown>,
  priceSources: readonly Pick<PriceSource, 'id'>[]
): number | null {
  const prices = priceSources
    .flatMap((s) => [row[`${s.id}PriceHuf`], row[`${s.id}ClubcardPriceHuf`]])
    .filter((v): v is number => typeof v === 'number' && v > 0);
  return prices.length > 0 ? Math.min(...prices) : null;
}

/**
 * The quotes to store after a refresh on the website. It cannot read a
 * desktop-only shop (Tesco), so it keeps the quote the desktop app last found
 * there rather than dropping it; the desktop's own refresh replaces it.
 */
export function keepDesktopOnlyQuotes(
  previous: MarketPrices | undefined,
  next: MarketPrices,
  priceSources: readonly Pick<PriceSource, 'id' | 'urlTemplate'>[]
): MarketPrices {
  let kept = next;
  for (const s of priceSources) {
    if (!isDesktopOnlySource(s) || isPriceQuote(next[s.id])) continue;
    const last = previous?.[s.id];
    if (isPriceQuote(last)) kept = { ...kept, [s.id]: last };
  }
  return kept;
}

/**
 * Picks the cheapest market prices for a set, resolved against the supplied
 * price sources and formatted for display. A live Clubcard price counts as
 * the source's price, marked as one, with the regular price beside it.
 *
 * GiftRegistryDialog and RegistryView each had a near-verbatim copy of this,
 * which had already drifted: they used different locales and different source
 * lists. Keeping one implementation means a registry and the card it came from
 * cannot disagree about the price.
 */
export function getLowestPrices(
  set: Pick<LegoSet, 'marketPrices' | 'setNumber' | 'name'>,
  priceSources: PriceSource[],
  displayCurrency: string,
  exchangeRates: ExchangeRates,
  limit = 2,
  now: number = Date.now()
): LowestPrice[] {
  if (!set.marketPrices) return [];

  const available: LowestPrice[] = [];

  for (const [sourceId, quote] of Object.entries(set.marketPrices)) {
    if (sourceId === 'error' || sourceId === 'exchangeRate') continue;
    if (!isPriceQuote(quote)) continue;

    const source = priceSources.find((ps) => ps.id === sourceId);
    if (!source) continue;

    if (!(quote.priceHuf > 0)) continue;
    const clubcard = liveClubcard(quote, now);
    const costValueHuf = clubcard?.priceHuf ?? quote.priceHuf;

    available.push({
      sourceName: source.name,
      url:
        quote.url ||
        source.urlTemplate
          .replace('{setNumber}', set.setNumber)
          .replace('{name}', encodeURIComponent(set.name)),
      priceText: formatPriceUtil(costValueHuf, displayCurrency, exchangeRates),
      costValueHuf,
      ...(clubcard
        ? {
            clubcard: true as const,
            regularPriceText: formatPriceUtil(quote.priceHuf, displayCurrency, exchangeRates),
          }
        : {}),
    });
  }

  available.sort((a, b) => a.costValueHuf - b.costValueHuf);
  return available.slice(0, limit);
}
