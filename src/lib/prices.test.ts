import { describe, it, expect } from 'vitest';
import {
  getLowestPrices,
  keepDesktopOnlyQuotes,
  liveClubcard,
  lowestHistoryHuf,
  priceHistoryColumns,
} from './prices';
import { PriceSource, LegoSet } from '../types';

const sources: PriceSource[] = [
  {
    id: 'amazon',
    name: 'Amazon EU',
    urlTemplate: 'https://a.test/{setNumber}',
    currency: 'EUR',
    color: '#000',
  },
  {
    id: 'bricklink',
    name: 'BrickLink',
    urlTemplate: 'https://b.test/{setNumber}',
    currency: 'EUR',
    color: '#111',
  },
  {
    id: 'arukereso',
    name: 'Arukereso',
    urlTemplate: 'https://c.test/{setNumber}',
    currency: 'HUF',
    color: '#222',
  },
];

const makeSet = (marketPrices: LegoSet['marketPrices']) =>
  ({ setNumber: '10305', name: 'Lion Knights Castle', marketPrices }) as LegoSet;

describe('getLowestPrices', () => {
  it('returns an empty list when there are no market prices', () => {
    expect(getLowestPrices(makeSet(undefined), sources, 'HUF', null)).toEqual([]);
  });

  it('sorts ascending by HUF cost and caps the result', () => {
    const result = getLowestPrices(
      makeSet({
        amazon: { price: 30, priceHuf: 12000 },
        bricklink: { price: 10, priceHuf: 4000 },
        arukereso: { price: 8000, priceHuf: 8000 },
      }),
      sources,
      'HUF',
      null
    );
    expect(result.map((r) => r.sourceName)).toEqual(['BrickLink', 'Arukereso']);
    expect(result[0].costValueHuf).toBe(4000);
  });

  it('honours a custom limit', () => {
    const result = getLowestPrices(
      makeSet({
        amazon: { price: 30, priceHuf: 12000 },
        bricklink: { price: 10, priceHuf: 4000 },
        arukereso: { price: 8000, priceHuf: 8000 },
      }),
      sources,
      'HUF',
      null,
      3
    );
    expect(result).toHaveLength(3);
  });

  // The exchangeRate and error keys share the marketPrices object with real
  // quotes; treating them as quotes previously produced NaN rows.
  it('skips the exchangeRate and error metadata keys', () => {
    const result = getLowestPrices(
      makeSet({ exchangeRate: 400, error: true, bricklink: { price: 10, priceHuf: 4000 } }),
      sources,
      'HUF',
      null
    );
    expect(result).toHaveLength(1);
    expect(result[0].sourceName).toBe('BrickLink');
  });

  it('skips sources that are not in the configured list', () => {
    const result = getLowestPrices(
      makeSet({ 'some-removed-source': { price: 1, priceHuf: 100 } }),
      sources,
      'HUF',
      null
    );
    expect(result).toEqual([]);
  });

  it('skips non-positive and malformed quotes', () => {
    const result = getLowestPrices(
      makeSet({
        amazon: { price: 0, priceHuf: 0 },
        bricklink: { price: 10, priceHuf: -5 },
        arukereso: undefined,
      }),
      sources,
      'HUF',
      null
    );
    expect(result).toEqual([]);
  });

  it('falls back to the source urlTemplate when the quote has no url', () => {
    const [first] = getLowestPrices(
      makeSet({ bricklink: { price: 10, priceHuf: 4000 } }),
      sources,
      'HUF',
      null
    );
    expect(first.url).toBe('https://b.test/10305');
  });

  it('prefers the url supplied on the quote', () => {
    const [first] = getLowestPrices(
      makeSet({ bricklink: { price: 10, priceHuf: 4000, url: 'https://direct.test/x' } }),
      sources,
      'HUF',
      null
    );
    expect(first.url).toBe('https://direct.test/x');
  });

  it('formats priceText in the requested display currency', () => {
    const [first] = getLowestPrices(
      makeSet({ bricklink: { price: 10, priceHuf: 4000 } }),
      sources,
      'EUR',
      { HUF: 400, EUR: 1 }
    );
    expect(first.priceText).toBe('€10.00');
  });
});

const tesco: PriceSource = {
  id: 'tesco',
  name: 'Tesco',
  urlTemplate: 'https://bevasarlas.tesco.hu/shop/hu-HU/search?query={setNumber}',
  currency: 'HUF',
  color: '#333',
};
const DURING = Date.parse('2026-12-01T12:00:00Z');
const AFTER = Date.parse('2026-12-09T00:00:00Z');
const tescoQuote = {
  price: 19990,
  priceHuf: 19990,
  url: 'https://bevasarlas.tesco.hu/shop/hu-HU/products/100895194',
  clubcardPrice: 13990,
  clubcardPriceHuf: 13990,
  clubcardUntil: '2026-12-08T23:00:00.000Z',
};

describe('liveClubcard', () => {
  it('is the Clubcard price while it runs, with its end', () => {
    expect(liveClubcard(tescoQuote, DURING)).toEqual({
      priceHuf: 13990,
      price: 13990,
      until: '2026-12-08T23:00:00.000Z',
    });
  });

  it('is null once it has ended, when it does not beat the regular price, or without one', () => {
    expect(liveClubcard(tescoQuote, AFTER)).toBeNull();
    expect(liveClubcard({ ...tescoQuote, clubcardPriceHuf: 19990 }, DURING)).toBeNull();
    expect(liveClubcard({ price: 10, priceHuf: 4000 }, DURING)).toBeNull();
  });
});

describe('getLowestPrices with a Clubcard price', () => {
  const set = makeSet({ tesco: tescoQuote, arukereso: { price: 15000, priceHuf: 15000 } });

  it('ranks by the Clubcard price and marks it, keeping the regular price beside it', () => {
    const [first, second] = getLowestPrices(set, [...sources, tesco], 'HUF', null, 2, DURING);
    expect(first).toMatchObject({
      sourceName: 'Tesco',
      costValueHuf: 13990,
      clubcard: true,
    });
    expect(first.priceText).toContain('13');
    expect(first.regularPriceText).toContain('19');
    expect(second).toMatchObject({ sourceName: 'Arukereso', costValueHuf: 15000 });
    expect(second).not.toHaveProperty('clubcard');
  });

  it('goes back to the regular price once the Clubcard price ends', () => {
    const [first, second] = getLowestPrices(set, [...sources, tesco], 'HUF', null, 2, AFTER);
    expect(first.sourceName).toBe('Arukereso');
    expect(second).toMatchObject({ sourceName: 'Tesco', costValueHuf: 19990 });
    expect(second).not.toHaveProperty('clubcard');
  });
});

describe('priceHistoryColumns', () => {
  it('writes each price in both columns, and a live Clubcard price as a pair of its own', () => {
    const marketPrices = {
      exchangeRate: 400,
      amazon: { price: 30, priceHuf: 12000 },
      tesco: tescoQuote,
    };
    expect(priceHistoryColumns(marketPrices, [...sources, tesco], DURING)).toEqual({
      amazonPrice: 30,
      amazonPriceHuf: 12000,
      tescoPrice: 19990,
      tescoPriceHuf: 19990,
      tescoClubcardPrice: 13990,
      tescoClubcardPriceHuf: 13990,
    });
    expect(priceHistoryColumns(marketPrices, [tesco], AFTER)).toEqual({
      tescoPrice: 19990,
      tescoPriceHuf: 19990,
    });
  });

  it('feeds the chart its lowest price, Clubcard included', () => {
    const row = { date: '2026-12-01', tescoPriceHuf: 19990, tescoClubcardPriceHuf: 13990 };
    expect(lowestHistoryHuf(row, [tesco])).toBe(13990);
    expect(lowestHistoryHuf({ date: '2026-12-01' }, [tesco])).toBeNull();
  });
});

describe('keepDesktopOnlyQuotes', () => {
  it("keeps the desktop's last Tesco quote when the website's refresh has none", () => {
    const previous = { tesco: tescoQuote, amazon: { price: 30, priceHuf: 12000 } };
    const next = { exchangeRate: 400, amazon: { price: 31, priceHuf: 12400 } };
    expect(keepDesktopOnlyQuotes(previous, next, [...sources, tesco])).toEqual({
      ...next,
      tesco: tescoQuote,
    });
  });

  it("keeps the local browser's last alza.hu quote when the website's refresh has none", () => {
    const alza: PriceSource = {
      id: 'alza',
      name: 'alza.hu',
      urlTemplate: 'https://www.alza.hu/jatekok/lego/18851136.htm',
      currency: 'HUF',
      color: '#0a0',
    };
    const alzaQuote = {
      price: 125850,
      priceHuf: 125850,
      url: 'https://www.alza.hu/lego-technic-42143-ferrari-daytona-sp3-d12345.htm',
    };
    const next = { exchangeRate: 400 };
    expect(keepDesktopOnlyQuotes({ alza: alzaQuote }, next, [alza])).toEqual({
      ...next,
      alza: alzaQuote,
    });
  });

  it('takes a fresh quote, and keeps nothing for a shop the website can read', () => {
    const fresh = { ...tescoQuote, price: 18990, priceHuf: 18990 };
    expect(keepDesktopOnlyQuotes({ tesco: tescoQuote }, { tesco: fresh }, [tesco])).toEqual({
      tesco: fresh,
    });
    const next = { exchangeRate: 400 };
    expect(keepDesktopOnlyQuotes({ amazon: { price: 30, priceHuf: 12000 } }, next, sources)).toBe(
      next
    );
  });
});
