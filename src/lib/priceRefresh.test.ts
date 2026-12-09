import { describe, expect, it } from 'vitest';
import type { MarketPrices, PriceSource } from '../types';
import {
  dailyTargets,
  needsPriceRefresh,
  priceRefreshWrites,
  requestTargets,
  setsToPrice,
} from './priceRefresh';

const source = (id: string): PriceSource => ({
  id,
  name: id,
  urlTemplate: `https://${id}.example/s?q={setNumber}`,
  currency: 'EUR',
  color: '#000000',
});

describe('priceRefreshWrites', () => {
  const prices: MarketPrices = {
    exchangeRate: 400,
    shopA: {
      price: 10,
      priceHuf: 4000,
      title: 'LEGO Promotional Polybag 633412',
      image: 'https://a/i.png',
    },
    error: false,
  };

  it('writes both columns per source that answered, and the exchange rate', () => {
    const { historyEntry } = priceRefreshWrites(
      { name: 'Castle', setNumber: '10305', productImage: 'https://x/y.png' },
      prices,
      [source('shopA'), source('shopB')],
      '2026-12-01'
    );
    expect(historyEntry).toEqual({
      date: '2026-12-01',
      exchangeRate: 400,
      shopAPrice: 10,
      shopAPriceHuf: 4000,
    });
  });

  const tesco: PriceSource = {
    ...source('tesco'),
    urlTemplate: 'https://bevasarlas.tesco.hu/shop/hu-HU/search?query={setNumber}',
    currency: 'HUF',
  };
  const tescoQuote = {
    price: 19990,
    priceHuf: 19990,
    clubcardPrice: 13990,
    clubcardPriceHuf: 13990,
    clubcardUntil: '2026-12-08T23:00:00.000Z',
  };
  const castle = { name: 'Castle', setNumber: '10305', productImage: 'https://x/y.png' };

  it('writes a live Clubcard price as a pair of columns of its own', () => {
    const { historyEntry } = priceRefreshWrites(
      castle,
      { exchangeRate: 400, tesco: tescoQuote },
      [tesco],
      '2026-12-01',
      Date.parse('2026-12-01T12:00:00Z')
    );
    expect(historyEntry).toEqual({
      date: '2026-12-01',
      exchangeRate: 400,
      tescoPrice: 19990,
      tescoPriceHuf: 19990,
      tescoClubcardPrice: 13990,
      tescoClubcardPriceHuf: 13990,
    });
  });

  it("keeps the desktop's last desktop-only quote when given the stored prices, never as a new reading", () => {
    const found: MarketPrices = { exchangeRate: 400, shopA: prices.shopA };
    const { setUpdate, historyEntry } = priceRefreshWrites(
      castle,
      found,
      [source('shopA'), tesco],
      '2026-12-01',
      123,
      { exchangeRate: 390, tesco: tescoQuote }
    );
    expect(setUpdate.marketPrices).toEqual({ ...found, tesco: tescoQuote });
    expect(historyEntry).toEqual({
      date: '2026-12-01',
      exchangeRate: 400,
      shopAPrice: 10,
      shopAPriceHuf: 4000,
    });
  });

  it('stores exactly what the refresh found when it is not given the stored prices', () => {
    const found: MarketPrices = { exchangeRate: 400, shopA: prices.shopA };
    const { setUpdate } = priceRefreshWrites(
      castle,
      found,
      [source('shopA'), tesco],
      '2026-12-01',
      123
    );
    expect(setUpdate.marketPrices).toBe(found);
  });

  it("keeps a real name and image, and fills a placeholder from the shop's listing", () => {
    const real = priceRefreshWrites(
      { name: 'Castle', setNumber: '633412', productImage: 'https://x/y.png' },
      prices,
      [source('shopA')],
      '2026-12-01',
      123
    ).setUpdate;
    expect(real).toEqual({ marketPrices: prices, lastPricesRefreshTime: 123 });

    const placeholder = priceRefreshWrites(
      { name: '633412', setNumber: '633412', productImage: null },
      prices,
      [source('shopA')],
      '2026-12-01',
      123
    ).setUpdate;
    expect(placeholder.name).toBeTruthy();
    expect(placeholder.name).not.toBe('633412');
    expect(placeholder.productImage).toBe('https://a/i.png');
  });
});

describe('which sets get their market price read', () => {
  const planned = { id: 'p1', status: 'planned' as const };
  const purchased = { id: 'o1', status: 'ordered' as const };
  const planned2 = { id: 'p2', status: 'planned' as const };
  const sets = [planned, purchased, planned2];

  it('needs a refresh for a planned set, never for a purchased one', () => {
    expect(needsPriceRefresh(planned)).toBe(true);
    expect(needsPriceRefresh(purchased)).toBe(false);
  });

  it('treats a set with no status as planned (an old record)', () => {
    expect(needsPriceRefresh({ status: undefined })).toBe(true);
    expect(needsPriceRefresh({})).toBe(true);
  });

  it('setsToPrice keeps the planned sets, in order', () => {
    expect(setsToPrice(sets).map((s) => s.id)).toEqual(['p1', 'p2']);
    expect(setsToPrice([purchased])).toEqual([]);
    expect(setsToPrice([])).toEqual([]);
  });

  it('dailyTargets is the 04:00 run: the planned sets of the whole account', () => {
    expect(dailyTargets(sets).map((s) => s.id)).toEqual(['p1', 'p2']);
    expect(dailyTargets([purchased])).toEqual([]);
  });

  it('requestTargets for a prices request names only planned sets, even when it names a purchased id', () => {
    expect(requestTargets('prices', sets, ['o1', 'p2']).map((s) => s.id)).toEqual(['p2']);
    expect(requestTargets('prices', sets, ['o1'])).toEqual([]);
  });

  it('requestTargets for details and all keeps a named purchased set (its details still refresh)', () => {
    expect(requestTargets('details', sets, ['o1', 'p2']).map((s) => s.id)).toEqual(['o1', 'p2']);
    expect(requestTargets('all', sets, ['o1']).map((s) => s.id)).toEqual(['o1']);
  });

  it('requestTargets ignores ids the account does not hold', () => {
    expect(requestTargets('prices', sets, ['gone', 'p1']).map((s) => s.id)).toEqual(['p1']);
  });
});
