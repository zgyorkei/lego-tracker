import { describe, expect, it } from 'vitest';
import type { LegoSet } from '../types';
import {
  applyReadings,
  bestPrice,
  countPriceDrops,
  hasDropped,
  isLower,
  sanitizeDropMap,
  type BestPrice,
  type DropMap,
} from './priceDrops';

type Quotes = NonNullable<LegoSet['marketPrices']>;

const quote = (price: number, priceHuf = price) => ({ price, priceHuf });

const planned = (
  id: string,
  refreshedAt: number | undefined,
  marketPrices: Quotes | undefined,
  over: Partial<LegoSet> = {}
): LegoSet =>
  ({
    id,
    setNumber: id,
    name: `Set ${id}`,
    status: 'planned',
    lastPricesRefreshTime: refreshedAt,
    marketPrices,
    ...over,
  }) as LegoSet;

const best = (source: string, price: number, priceHuf = price): BestPrice => ({
  source,
  price,
  priceHuf,
});

describe('bestPrice', () => {
  it('is the cheapest quote in HUF, with its source and own-currency price', () => {
    expect(
      bestPrice({
        marketPrices: {
          exchangeRate: 400,
          amazon: quote(30, 12000),
          bricklink: quote(25, 10000),
          kocka: quote(11000),
        },
      })
    ).toEqual({ source: 'bricklink', price: 25, priceHuf: 10000 });
  });

  it('skips the metadata keys and quotes with no price', () => {
    expect(
      bestPrice({
        marketPrices: { exchangeRate: 400, amazon: quote(0, 0), bricklink: undefined },
      })
    ).toBeNull();
    expect(bestPrice({ marketPrices: { exchangeRate: 400 } })).toBeNull();
    expect(bestPrice({})).toBeNull();
  });

  it('is nothing for a refresh that failed, even with old quotes beside the error', () => {
    expect(bestPrice({ marketPrices: { error: true, amazon: quote(9000) } })).toBeNull();
  });
});

describe('isLower', () => {
  it('compares the same source in its own currency, so a moving rate is not a drop', () => {
    // 25 EUR at a weaker forint is more HUF, but the shop's price did not change
    expect(isLower(best('bricklink', 25, 9000), best('bricklink', 25, 10000))).toBe(false);
    expect(isLower(best('bricklink', 25, 11000), best('bricklink', 25, 10000))).toBe(false);
    // a real cut of the shop's own price
    expect(isLower(best('bricklink', 24, 11000), best('bricklink', 25, 10000))).toBe(true);
    expect(isLower(best('bricklink', 26, 9000), best('bricklink', 25, 10000))).toBe(false);
  });

  it('compares another source in HUF', () => {
    expect(isLower(best('amazon', 30, 9500), best('bricklink', 25, 10000))).toBe(true);
    expect(isLower(best('amazon', 20, 10500), best('bricklink', 25, 10000))).toBe(false);
    expect(isLower(best('amazon', 30, 10000), best('bricklink', 25, 10000))).toBe(false);
  });
});

describe('hasDropped', () => {
  it('is false with only one reading', () => {
    expect(hasDropped({ refreshedAt: 1, best: best('a', 5), previous: null })).toBe(false);
  });

  it('is true when the latest reading is lower than the one before', () => {
    expect(hasDropped({ refreshedAt: 2, best: best('a', 4), previous: best('a', 5) })).toBe(true);
    expect(hasDropped({ refreshedAt: 2, best: best('a', 5), previous: best('a', 5) })).toBe(false);
  });
});

describe('applyReadings', () => {
  it('takes the first reading of a set with no previous one', () => {
    const map = applyReadings({}, [planned('a', 100, { shop: quote(50) })]);
    expect(map).toEqual({ a: { refreshedAt: 100, best: best('shop', 50), previous: null } });
  });

  it('moves the best price to previous when a newer refresh arrives', () => {
    const first = applyReadings({}, [planned('a', 100, { shop: quote(50) })]);
    const second = applyReadings(first, [planned('a', 200, { shop: quote(40) })]);
    expect(second.a).toEqual({
      refreshedAt: 200,
      best: best('shop', 40),
      previous: best('shop', 50),
    });
    expect(hasDropped(second.a)).toBe(true);
  });

  it('ignores a refresh that is the same or older', () => {
    const first = applyReadings({}, [planned('a', 100, { shop: quote(50) })]);
    expect(applyReadings(first, [planned('a', 100, { shop: quote(10) })])).toBe(first);
    expect(applyReadings(first, [planned('a', 50, { shop: quote(10) })])).toBe(first);
  });

  it('does not count a refresh that failed or found no price, and keeps the readings it has', () => {
    const first = applyReadings({}, [planned('a', 100, { shop: quote(50) })]);
    expect(applyReadings(first, [planned('a', 200, { error: true })])).toBe(first);
    expect(applyReadings(first, [planned('a', 300, { shop: quote(0, 0) })])).toBe(first);
    expect(applyReadings(first, [planned('a', 400, undefined)])).toBe(first);
    // the next good refresh is compared with the last good reading
    const next = applyReadings(first, [planned('a', 500, { shop: quote(45) })]);
    expect(next.a.previous).toEqual(best('shop', 50));
  });

  it('skips a set that is not planned, and one that never had a refresh', () => {
    const map = applyReadings({}, [
      planned('a', 100, { shop: quote(50) }, { status: 'ordered' }),
      planned('b', undefined, { shop: quote(50) }),
    ]);
    expect(map).toEqual({});
  });

  it('returns the same object when nothing changed, and does not touch the one it was given', () => {
    const sets = [planned('a', 100, { shop: quote(50) })];
    const map: DropMap = {};
    const once = applyReadings(map, sets);
    expect(once).not.toBe(map);
    expect(map).toEqual({});
    expect(applyReadings(once, sets)).toBe(once);
    expect(applyReadings(map, [])).toBe(map);
  });

  it('keeps the newest 500 readings at most, dropping the oldest', () => {
    const sets = Array.from({ length: 502 }, (_, i) =>
      planned(`s${i}`, 1000 + i, { shop: quote(10) })
    );
    const map = applyReadings({}, sets);
    const ids = Object.keys(map);
    expect(ids).toHaveLength(500);
    expect(ids).not.toContain('s0');
    expect(ids).not.toContain('s1');
    expect(ids).toContain('s2');
    expect(ids).toContain('s501');
  });
});

describe('sanitizeDropMap', () => {
  const good = { refreshedAt: 5, best: best('a', 4), previous: best('a', 5) };

  it('keeps well-formed records, with or without a previous reading', () => {
    const raw = { x: good, y: { ...good, previous: null } };
    expect(sanitizeDropMap(raw)).toEqual(raw);
  });

  it('drops anything malformed, and is empty for a value that is not an object', () => {
    expect(
      sanitizeDropMap({
        ok: good,
        noTime: { best: best('a', 4), previous: null },
        badBest: { refreshedAt: 5, best: { source: 'a' }, previous: null },
        nanPrice: {
          refreshedAt: 5,
          best: { source: 'a', price: NaN, priceHuf: 1 },
          previous: null,
        },
        noPrevious: { refreshedAt: 5, best: best('a', 4) },
        badPrevious: { refreshedAt: 5, best: best('a', 4), previous: 'x' },
        text: 'x',
        nothing: null,
      })
    ).toEqual({ ok: good });
    expect(sanitizeDropMap(null)).toEqual({});
    expect(sanitizeDropMap('text')).toEqual({});
    expect(sanitizeDropMap([good])).toEqual({});
    expect(sanitizeDropMap(7)).toEqual({});
  });
});

describe('countPriceDrops', () => {
  const dropped = { refreshedAt: 2, best: best('a', 4), previous: best('a', 5) };
  const flat = { refreshedAt: 2, best: best('a', 5), previous: best('a', 5) };
  const first = { refreshedAt: 2, best: best('a', 5), previous: null };

  it('counts the planned sets whose latest reading is lower', () => {
    const sets = [
      planned('a', 2, {}),
      planned('b', 2, {}),
      planned('c', 2, {}),
      planned('d', 2, {}),
    ];
    expect(countPriceDrops(sets, { a: dropped, b: flat, c: first, d: dropped })).toBe(2);
  });

  it('does not count an ordered set, a set with no record, or an empty list', () => {
    const sets = [planned('a', 2, {}, { status: 'ordered' }), planned('b', 2, {})];
    expect(countPriceDrops(sets, { a: dropped })).toBe(0);
    expect(countPriceDrops([], { a: dropped })).toBe(0);
  });

  it('follows the full path: two refreshes, one cheaper', () => {
    const before = [planned('a', 100, { shop: quote(50) }), planned('b', 100, { shop: quote(70) })];
    const after = [planned('a', 200, { shop: quote(45) }), planned('b', 200, { shop: quote(75) })];
    const seen = applyReadings({}, before);
    expect(countPriceDrops(before, seen)).toBe(0);
    const now = applyReadings(seen, after);
    expect(countPriceDrops(after, now)).toBe(1);
  });

  // LT.FIRESTORE-QUOTA.FIX-6: an unchanged set is not rewritten, so a drop is cleared by the next run, not
  // by the set's own next reading.
  describe('with sets a run leaves as they were', () => {
    const HOUR = 60 * 60 * 1000;
    const RUN = Date.parse('2026-12-02T04:00:00Z');
    const drop = { refreshedAt: RUN, best: best('a', 4), previous: best('a', 5) };

    it('counts a drop from the newest run, although it is the only set written', () => {
      // b was unchanged and carries yesterday's time, c carries the run's stamp
      const sets = [
        planned('a', RUN, {}),
        planned('b', RUN - 24 * HOUR, {}),
        planned('c', RUN, {}),
      ];
      expect(countPriceDrops(sets, { a: drop })).toBe(1);
    });

    it("clears a drop when the next day's run has come, with the set itself untouched", () => {
      const nextRun = RUN + 24 * HOUR;
      // a is unchanged since the drop; another set carries the new run's stamp
      const sets = [planned('a', RUN, {}), planned('b', nextRun, {})];
      expect(countPriceDrops(sets, { a: drop })).toBe(0);
    });

    it('keeps a drop through another run within 18 hours, such as one card or a manual refresh', () => {
      const sets = [planned('a', RUN, {}), planned('b', RUN + 17 * HOUR, {})];
      expect(countPriceDrops(sets, { a: drop })).toBe(1);
      const later = [planned('a', RUN, {}), planned('b', RUN + 18 * HOUR, {})];
      expect(countPriceDrops(later, { a: drop })).toBe(0);
    });

    it('counts the newest run over every set, an ordered one included', () => {
      const sets = [
        planned('a', RUN, {}),
        planned('o', RUN + 20 * HOUR, {}, { status: 'ordered' }),
      ];
      expect(countPriceDrops(sets, { a: drop })).toBe(0);
    });

    it('still counts when no set has a refresh time', () => {
      expect(countPriceDrops([planned('a', undefined, {})], { a: drop })).toBe(1);
    });

    it("follows two days: the drop shows on the day, is gone the next, and a lone card's refresh keeps it", () => {
      const day1 = [planned('a', RUN, { shop: quote(45) }), planned('b', RUN, { shop: quote(70) })];
      const seen = applyReadings({}, [
        planned('a', RUN - 24 * HOUR, { shop: quote(50) }),
        planned('b', RUN - 24 * HOUR, { shop: quote(70) }),
      ]);
      const afterDay1 = applyReadings(seen, day1);
      expect(countPriceDrops(day1, afterDay1)).toBe(1);
      // a card of b is refreshed in the evening, at an unchanged price: b is stamped, a is not
      const evening = [day1[0], planned('b', RUN + 10 * HOUR, { shop: quote(70) })];
      expect(countPriceDrops(evening, applyReadings(afterDay1, evening))).toBe(1);
      // day 2: a is unchanged and not written, the run stamps b
      const day2 = [day1[0], planned('b', RUN + 24 * HOUR, { shop: quote(70) })];
      expect(countPriceDrops(day2, applyReadings(afterDay1, day2))).toBe(0);
    });
  });
});
