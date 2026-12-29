import { isPriceQuote } from '../types';

/**
 * LT.PRICE-ORDER: how a set card lists its watched price sources. A source that
 * has a price comes first, each as a tile of its own; the sources that have none
 * hold no information, so they slide to the back and share one small tile
 * (`SetCard`'s "No price" tile). Inside each group the order is the one the user
 * keeps in the source list (never sorted by price: the tiles show every source's
 * own figure, and the cheapest is already marked by the deal colouring).
 *
 * "Has a price" is the one rule `isPriceQuote` states (a quote with a numeric
 * priceHuf), the same test the tile used to make to show N/A.
 */

/** The sources of a set card, split by whether `prices` holds a quote for them. */
export function splitSourcesByPrice<S extends { id: string }>(
  sources: readonly S[],
  prices: Record<string, unknown> | null | undefined
): { priced: S[]; unpriced: S[] } {
  const priced: S[] = [];
  const unpriced: S[] = [];
  for (const source of sources) {
    // An own-property read: a source id such as "constructor" is no quote.
    const quote =
      prices && Object.prototype.hasOwnProperty.call(prices, source.id) ? prices[source.id] : null;
    (isPriceQuote(quote) ? priced : unpriced).push(source);
  }
  return { priced, unpriced };
}

/**
 * The sources in the order of `held` (a list of ids shown a moment ago), so a
 * card can keep what it shows while the user is scrolling it: a source not in
 * `held` (added meanwhile) goes after them in its own order, an id no longer in
 * `sources` is dropped.
 */
export function orderLike<S extends { id: string }>(
  sources: readonly S[],
  held: readonly string[]
): S[] {
  const rank = new Map(held.map((id, i) => [id, i] as const));
  const known = sources.filter((s) => rank.has(s.id));
  const added = sources.filter((s) => !rank.has(s.id));
  known.sort((a, b) => (rank.get(a.id) as number) - (rank.get(b.id) as number));
  return [...known, ...added];
}
