import { describe, it, expect } from 'vitest';
import type { LegoSet, PriceQuote, PriceSource } from '../types';
import {
  DEFAULT_DEAL_THRESHOLD,
  clampThreshold,
  compareDeals,
  countDeals,
  dealHint,
  dealInfo,
  dealLists,
  dealThresholdUpdate,
  discountPct,
  isValidThreshold,
  leftOutNote,
  meetsThreshold,
  ownThreshold,
  pctLabel,
  savingInfo,
  thresholdOf,
} from './deals';

const NOW = Date.parse('2026-12-25T10:00:00Z');

const sources: PriceSource[] = [
  {
    id: 'amazon',
    name: 'Amazon EU',
    urlTemplate: 'https://a.test/{setNumber}',
    currency: 'EUR',
    color: '#000',
  },
  {
    id: 'arukereso',
    name: 'Arukereso',
    urlTemplate: 'https://c.test/{setNumber}',
    currency: 'HUF',
    color: '#222',
  },
  {
    id: 'tesco',
    name: 'Tesco',
    urlTemplate: 'https://t.test/{setNumber}',
    currency: 'HUF',
    color: '#333',
  },
];

const quote = (priceHuf: number, extra: Partial<PriceQuote> = {}): PriceQuote => ({
  price: priceHuf,
  priceHuf,
  ...extra,
});

const makeSet = (overrides: Partial<LegoSet>): LegoSet => ({
  id: 'id-1',
  userId: 'owner-uid',
  setNumber: '10305',
  name: 'Lion Knights Castle',
  status: 'planned',
  priority: 'medium',
  legoPriceHuf: 100000,
  productImage: '',
  legoUrl: '',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  ...overrides,
});

describe('the percentage', () => {
  it('starts at 20 and is a whole number from 1 to 90', () => {
    expect(DEFAULT_DEAL_THRESHOLD).toBe(20);
    expect(clampThreshold(0)).toBe(1);
    expect(clampThreshold(-5)).toBe(1);
    expect(clampThreshold(91)).toBe(90);
    expect(clampThreshold(12.6)).toBe(13);
    expect(clampThreshold('35')).toBe(35);
    expect(clampThreshold('')).toBe(20);
    expect(clampThreshold('abc', 15)).toBe(15);
    expect(clampThreshold(undefined, 25)).toBe(25);
  });

  it('accepts only what the rules accept', () => {
    expect(isValidThreshold(1)).toBe(true);
    expect(isValidThreshold(90)).toBe(true);
    expect(isValidThreshold(0)).toBe(false);
    expect(isValidThreshold(91)).toBe(false);
    expect(isValidThreshold(10.5)).toBe(false);
    expect(isValidThreshold('10')).toBe(false);
    expect(isValidThreshold(null)).toBe(false);
  });

  it("uses the set's own percentage, else the global one", () => {
    expect(thresholdOf(makeSet({}), 20)).toBe(20);
    expect(thresholdOf(makeSet({ dealThreshold: null }), 20)).toBe(20);
    expect(thresholdOf(makeSet({ dealThreshold: 10 }), 20)).toBe(10);
    expect(ownThreshold(makeSet({ dealThreshold: 10 }))).toBe(10);
    // A stored value the rules would refuse is not trusted.
    expect(thresholdOf(makeSet({ dealThreshold: 0 }), 20)).toBe(20);
    expect(ownThreshold(makeSet({ dealThreshold: 120 }))).toBeNull();
  });
});

describe('the discount', () => {
  it('is lego.com less the price, over lego.com, in percent', () => {
    expect(discountPct(100000, 80000)).toBeCloseTo(20);
    expect(discountPct(100000, 110000)).toBeCloseTo(-10);
    expect(discountPct(0, 5000)).toBe(0);
  });

  it('meets a percentage when it is at least that much below, not above', () => {
    expect(meetsThreshold(20, 20)).toBe(true);
    // Floating point: (144990 - 115992) / 144990 is 19.99999...
    expect(meetsThreshold(discountPct(144990, 115992), 20)).toBe(true);
    expect(meetsThreshold(19.98, 20)).toBe(false);
    expect(meetsThreshold(0, 1)).toBe(false);
    expect(meetsThreshold(-5, 1)).toBe(false);
  });

  it('labels with one decimal and a plain hyphen', () => {
    expect(pctLabel(23.14)).toBe('-23.1%');
  });
});

describe('dealInfo', () => {
  it('compares the lowest tracked price with lego.com', () => {
    const set = makeSet({
      marketPrices: { amazon: quote(85000), arukereso: quote(78000), exchangeRate: 400 },
    });
    const info = dealInfo(set, sources, 20, NOW)!;
    expect(info.priceHuf).toBe(78000);
    expect(info.sourceName).toBe('Arukereso');
    expect(info.discount).toBeCloseTo(22);
    expect(info.threshold).toBe(20);
    expect(info.own).toBe(false);
    expect(info.deal).toBe(true);
  });

  it('counts a running Clubcard price, not an expired one', () => {
    const live = makeSet({
      marketPrices: {
        tesco: quote(95000, {
          clubcardPrice: 75000,
          clubcardPriceHuf: 75000,
          clubcardUntil: '2026-12-31T00:00:00Z',
        }),
      },
    });
    expect(dealInfo(live, sources, 20, NOW)).toMatchObject({
      priceHuf: 75000,
      clubcard: true,
      deal: true,
    });
    const expired = makeSet({
      marketPrices: {
        tesco: quote(95000, {
          clubcardPrice: 75000,
          clubcardPriceHuf: 75000,
          clubcardUntil: '2026-12-01T00:00:00Z',
        }),
      },
    });
    expect(dealInfo(expired, sources, 20, NOW)).toMatchObject({ priceHuf: 95000, deal: false });
  });

  it("follows the set's own percentage over the global one", () => {
    const set = makeSet({ dealThreshold: 10, marketPrices: { arukereso: quote(88000) } });
    expect(dealInfo(set, sources, 20, NOW)).toMatchObject({ threshold: 10, own: true, deal: true });
    const strict = makeSet({ dealThreshold: 30, marketPrices: { arukereso: quote(75000) } });
    expect(dealInfo(strict, sources, 20, NOW)).toMatchObject({ threshold: 30, deal: false });
  });

  it('is null without a lego.com price or without a tracked price', () => {
    expect(
      dealInfo(
        makeSet({ legoPriceHuf: 0, marketPrices: { arukereso: quote(1) } }),
        sources,
        20,
        NOW
      )
    ).toBeNull();
    expect(dealInfo(makeSet({}), sources, 20, NOW)).toBeNull();
    // A quote from a source that is not in the list does not count.
    expect(
      dealInfo(makeSet({ marketPrices: { gone: quote(50000) } }), sources, 20, NOW)
    ).toBeNull();
  });
});

describe('savingInfo', () => {
  it('is lego.com less what was paid, times the quantity', () => {
    const s = savingInfo(makeSet({ status: 'ordered', orderedPriceHuf: 80000, quantity: 2 }))!;
    expect(s.savedHuf).toBe(20000);
    expect(s.savedTotalHuf).toBe(40000);
    expect(s.discount).toBeCloseTo(20);
  });

  it('is null for a planned set or one without both prices', () => {
    expect(savingInfo(makeSet({ orderedPriceHuf: 80000 }))).toBeNull();
    expect(savingInfo(makeSet({ status: 'ordered' }))).toBeNull();
    expect(
      savingInfo(makeSet({ status: 'ordered', legoPriceHuf: 0, orderedPriceHuf: 5 }))
    ).toBeNull();
  });
});

describe('dealLists', () => {
  const sets = [
    makeSet({
      id: 'a',
      setNumber: '1',
      priority: 'low',
      marketPrices: { arukereso: quote(70000) },
    }),
    makeSet({
      id: 'b',
      setNumber: '2',
      priority: 'high',
      marketPrices: { arukereso: quote(78000) },
    }),
    makeSet({ id: 'c', setNumber: '3', marketPrices: { arukereso: quote(90000) } }),
    makeSet({ id: 'd', setNumber: '4', marketPrices: { arukereso: quote(85000) } }),
    makeSet({ id: 'e', setNumber: '5', marketPrices: { arukereso: quote(120000) } }),
    makeSet({ id: 'f', setNumber: '6', legoPriceHuf: 0 }),
    makeSet({ id: 'g', setNumber: '7' }),
    makeSet({
      id: 'h',
      setNumber: '8',
      status: 'ordered',
      orderedPriceHuf: 90000,
      orderedDate: '2026-11-01',
    }),
    makeSet({
      id: 'i',
      setNumber: '9',
      status: 'ordered',
      orderedPriceHuf: 60000,
      orderedDate: '2026-12-01',
    }),
    makeSet({ id: 'j', setNumber: '10', status: 'ordered' }),
  ];

  it('splits the planned sets and counts the ones left out', () => {
    const lists = dealLists(sets, sources, 20, NOW);
    expect(lists.deals.map((d) => d.set.id)).toEqual(['a', 'b']);
    expect(lists.near.map((d) => d.set.id)).toEqual(['d', 'c']);
    expect(lists.planned).toBe(7);
    expect(lists.noLegoPrice).toBe(1);
    expect(lists.noTrackedPrice).toBe(1);
    expect(lists.best).toBeCloseTo(30);
  });

  it('lists purchased savings newest first with their total', () => {
    const lists = dealLists(sets, sources, 20, NOW);
    expect(lists.purchased.map((p) => p.set.id)).toEqual(['i', 'h']);
    expect(lists.purchasedLeftOut).toBe(1);
    expect(lists.savedTotalHuf).toBe(50000);
  });

  it('puts the lowest price first and the rest in ascending order (LT.DEALS.PRICE-ORDER)', () => {
    // a (70000) is the lowest, though b is the higher priority: priority no longer orders the list.
    const deals = dealLists(sets, sources, 20, NOW).deals;
    expect(deals.map((d) => d.set.id)).toEqual(['a', 'b']);
    expect(deals.map((d) => d.priceHuf)).toEqual([70000, 78000]);
  });

  it('keeps at most four near misses', () => {
    const many = Array.from({ length: 6 }, (_, i) =>
      makeSet({
        id: `n${i}`,
        setNumber: `n${i}`,
        marketPrices: { arukereso: quote(95000 - i * 1000) },
      })
    );
    const near = dealLists(many, sources, 20, NOW).near;
    expect(near).toHaveLength(4);
    expect(near[0].set.id).toBe('n5');
  });

  it('counts the deals for the header button', () => {
    expect(countDeals(sets, sources, 20, NOW)).toBe(2);
    expect(countDeals(sets, sources, 10, NOW)).toBe(4);
  });
});

describe('the Deals order (LT.DEALS.PRICE-ORDER)', () => {
  // The user, 1 Jan 2027: "lego tracker deals should show the lowest price at the first, and the
  // rest in ascending order". It replaces "newest deal first, also consider priority".
  const priced = (id: string, setNumber: string, priceHuf: number, extra: Partial<LegoSet> = {}) =>
    makeSet({ id, setNumber, marketPrices: { arukereso: quote(priceHuf) }, ...extra });

  it('lists five deals lowest price first, then ascending, whatever order they arrive in', () => {
    const arrival = [
      priced('f', '6', 80000),
      priced('c', '3', 72000, { priority: 'low' }),
      priced('e', '5', 60000, { priority: 'low' }),
      priced('g', '7', 66000, { priority: 'high' }),
      priced('d', '4', 75000, { priority: 'high' }),
    ];
    const deals = dealLists(arrival, sources, 20, NOW).deals;
    expect(deals.map((d) => d.set.id)).toEqual(['e', 'g', 'c', 'd', 'f']);
    expect(deals.map((d) => d.priceHuf)).toEqual([60000, 66000, 72000, 75000, 80000]);
    // The same input the other way round gives the same list.
    expect(dealLists([...arrival].reverse(), sources, 20, NOW).deals.map((d) => d.set.id)).toEqual([
      'e',
      'g',
      'c',
      'd',
      'f',
    ]);
  });

  it('puts the lowest price first even when it is the smaller discount', () => {
    // A cheap set with a small discount against one that is dearer with a big discount.
    const cheap = priced('cheap', '1', 40000, { legoPriceHuf: 50000 }); // 20% off, 40000
    const dear = priced('dear', '2', 100000, { legoPriceHuf: 200000 }); // 50% off, 100000
    const deals = dealLists([dear, cheap], sources, 20, NOW).deals;
    expect(deals.map((d) => d.set.id)).toEqual(['cheap', 'dear']);
    expect(deals[0].discount).toBeLessThan(deals[1].discount);
  });

  it('counts a running Clubcard price as the set price', () => {
    const club = makeSet({
      id: 'club',
      setNumber: '8',
      marketPrices: {
        tesco: quote(95000, {
          clubcardPrice: 61000,
          clubcardPriceHuf: 61000,
          clubcardUntil: '2026-12-31T00:00:00Z',
        }),
      },
    });
    const deals = dealLists(
      [priced('p', '9', 62000), club, priced('q', '10', 70000)],
      sources,
      20,
      NOW
    ).deals;
    expect(deals.map((d) => d.set.id)).toEqual(['club', 'p', 'q']);
    expect(deals[0]).toMatchObject({ priceHuf: 61000, clubcard: true });
  });

  it('breaks an equal price by the bigger discount, then the set number', () => {
    const lowDiscount = priced('x', '9', 70000); // 30% off 100000
    const bigDiscount = priced('y', '8', 70000, { legoPriceHuf: 120000 }); // 41.7% off
    const sameDiscountLowerNumber = priced('z', '5', 70000);
    const deals = dealLists(
      [lowDiscount, sameDiscountLowerNumber, bigDiscount],
      sources,
      20,
      NOW
    ).deals;
    expect(deals.map((d) => d.set.id)).toEqual(['y', 'z', 'x']);
    // The order is a pure comparison of the two deals: a tie never depends on the input order.
    expect(
      [...deals]
        .reverse()
        .sort(compareDeals)
        .map((d) => d.set.id)
    ).toEqual(['y', 'z', 'x']);
    expect(compareDeals(deals[0], deals[0])).toBe(0);
  });

  it('leaves the near misses and the purchased list as they were', () => {
    const lists = dealLists(
      [
        priced('d1', '1', 70000),
        priced('n1', '2', 90000), // 10% off: not a deal at 20%, a near miss
        priced('n2', '3', 85000), // 15% off: nearer
        makeSet({
          id: 'p1',
          setNumber: '4',
          status: 'ordered',
          orderedPriceHuf: 90000,
          orderedDate: '2026-11-01',
        }),
        makeSet({
          id: 'p2',
          setNumber: '5',
          status: 'ordered',
          orderedPriceHuf: 60000,
          orderedDate: '2026-12-01',
        }),
      ],
      sources,
      20,
      NOW
    );
    // Near misses: nearest to their percentage first, not by price.
    expect(lists.near.map((d) => d.set.id)).toEqual(['n2', 'n1']);
    // Purchased: newest purchase first.
    expect(lists.purchased.map((p) => p.set.id)).toEqual(['p2', 'p1']);
  });
});

describe('leftOutNote', () => {
  it('says how many sets could not be compared', () => {
    expect(leftOutNote({ noLegoPrice: 0, noTrackedPrice: 0 })).toBe('');
    expect(leftOutNote({ noLegoPrice: 1, noTrackedPrice: 0 })).toBe(
      'Left out: 1 planned set has no lego.com price.'
    );
    expect(leftOutNote({ noLegoPrice: 2, noTrackedPrice: 3 })).toBe(
      'Left out: 2 planned sets have no lego.com price, 3 have no tracked price yet.'
    );
  });
});

describe('dealHint', () => {
  const set = makeSet({ marketPrices: { arukereso: quote(85000) } });

  it('says at once whether the set shows at the chosen percentage', () => {
    expect(dealHint(set, sources, 20, null, NOW)).toEqual({
      text: 'Now 15.0% below lego.com. At 20% this set stays out of Deals. The global percentage is not changed.',
      deal: false,
    });
    expect(dealHint(set, sources, 20, 15, NOW).deal).toBe(true);
    expect(dealHint(set, sources, 20, 15, NOW).text).toContain('At 15% this set shows in Deals.');
  });

  it('names a missing price', () => {
    expect(dealHint(makeSet({ legoPriceHuf: 0 }), sources, 20, null, NOW).text).toMatch(
      /^No lego.com price yet/
    );
    expect(dealHint(makeSet({}), sources, 20, null, NOW).text).toMatch(/^No tracked price yet/);
    expect(
      dealHint(makeSet({ marketPrices: { arukereso: quote(110000) } }), sources, 20, null, NOW).text
    ).toMatch(/^Now 10.0% above lego.com/);
  });
});

describe('dealThresholdUpdate', () => {
  it('writes only a change', () => {
    expect(dealThresholdUpdate(makeSet({}), 15)).toEqual({ dealThreshold: 15 });
    expect(dealThresholdUpdate(makeSet({ dealThreshold: 15 }), 15)).toBeNull();
    expect(dealThresholdUpdate(makeSet({ dealThreshold: 15 }), 16)).toEqual({ dealThreshold: 16 });
    expect(dealThresholdUpdate(makeSet({ dealThreshold: 15 }), 200)).toEqual({ dealThreshold: 90 });
  });

  it('clears the own percentage with null, and does nothing when there is none', () => {
    expect(dealThresholdUpdate(makeSet({ dealThreshold: 15 }), null)).toEqual({
      dealThreshold: null,
    });
    expect(dealThresholdUpdate(makeSet({}), null)).toBeNull();
    expect(dealThresholdUpdate(makeSet({ dealThreshold: null }), null)).toBeNull();
    // A stored value the rules would refuse is cleared.
    expect(dealThresholdUpdate(makeSet({ dealThreshold: 0 }), null)).toEqual({
      dealThreshold: null,
    });
  });
});
