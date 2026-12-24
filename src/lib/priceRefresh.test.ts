import { describe, expect, it } from 'vitest';
import type { MarketPrices, PriceQuote, PriceSource } from '../types';
import {
  batchRefreshPlan,
  dailyTargets,
  marketPricesDiffer,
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
    expect(setUpdate?.marketPrices).toEqual({ ...found, tesco: tescoQuote });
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
    expect(setUpdate?.marketPrices).toBe(found);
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
    expect(placeholder?.name).toBeTruthy();
    expect(placeholder?.name).not.toBe('633412');
    expect(placeholder?.productImage).toBe('https://a/i.png');
  });
});

// LT.FIRESTORE-QUOTA.FIX-6: the set document is written only when what it shows changed; the
// history row is written every run.
describe('priceRefreshWrites writes the set only when something it shows changed', () => {
  const sources = [source('shopA'), source('shopB')];
  const castle = { name: 'Castle', setNumber: '10305', productImage: 'https://x/y.png' };
  const quote = (over: Partial<PriceQuote> = {}): PriceQuote => ({
    price: 10,
    priceHuf: 4000,
    priceEur: 10,
    store: 'Shop A',
    url: 'https://a/p/10305',
    ...over,
  });
  const stored: MarketPrices = { exchangeRate: 400, shopA: quote(), shopB: quote({ price: 5 }) };
  const run = (found: MarketPrices, options?: { stamp?: boolean }, previous?: MarketPrices) =>
    priceRefreshWrites(
      { ...castle, marketPrices: stored },
      found,
      sources,
      '2026-12-02',
      777,
      previous,
      options
    );

  it('gives the history row alone for an unchanged quote', () => {
    const { setUpdate, historyEntry } = run({
      exchangeRate: 400,
      shopA: quote(),
      shopB: quote({ price: 5 }),
    });
    expect(setUpdate).toBeNull();
    expect(historyEntry).toEqual({
      date: '2026-12-02',
      exchangeRate: 400,
      shopAPrice: 10,
      shopAPriceHuf: 4000,
      shopBPrice: 5,
      shopBPriceHuf: 4000,
    });
  });

  it('gives both writes for a changed price, a new shop price or a lost one', () => {
    const cheaper = run({ ...stored, shopA: quote({ price: 9, priceHuf: 3600 }) });
    expect(cheaper.setUpdate).toMatchObject({ lastPricesRefreshTime: 777 });
    expect(cheaper.setUpdate?.marketPrices?.shopA).toMatchObject({ price: 9, priceHuf: 3600 });
    expect(cheaper.historyEntry.shopAPriceHuf).toBe(3600);

    const onlyA: MarketPrices = { exchangeRate: 400, shopA: quote() };
    expect(run(onlyA).setUpdate).not.toBeNull();
    expect(run({ ...stored, shopB: undefined }).setUpdate).not.toBeNull();
    expect(
      run({ ...stored, shopA: undefined, shopB: undefined, error: true }).setUpdate
    ).not.toBeNull();
    // a source that had no price gets one
    expect(
      priceRefreshWrites({ ...castle, marketPrices: onlyA }, stored, sources, '2026-12-02', 1)
        .setUpdate
    ).not.toBeNull();
  });

  it('writes a set that has no stored prices yet, once', () => {
    const found: MarketPrices = { exchangeRate: 400, shopA: quote() };
    expect(priceRefreshWrites(castle, found, sources, '2026-12-02', 777).setUpdate).toMatchObject({
      marketPrices: found,
      lastPricesRefreshTime: 777,
    });
    expect(
      priceRefreshWrites({ ...castle, marketPrices: found }, found, sources, '2026-12-02', 777)
        .setUpdate
    ).toBeNull();
  });

  it('does not count the exchange rate or the EUR amount moving', () => {
    expect(
      run({
        exchangeRate: 412,
        shopA: quote({ priceEur: 9.7 }),
        shopB: quote({ price: 5, priceEur: 9.7 }),
      }).setUpdate
    ).toBeNull();
  });

  it('does not count the derived amount drifting up to about 1 percent, either way round', () => {
    // a EUR shop keeps its price and the forint amount follows the rate
    expect(run({ ...stored, shopA: quote({ priceHuf: 4000 * 1.009 }) }).setUpdate).toBeNull();
    // BrickLink keeps its forint amount and the price in euro follows
    expect(run({ ...stored, shopA: quote({ price: 10 * 0.991 }) }).setUpdate).toBeNull();
    // beyond that it is a new price
    expect(run({ ...stored, shopA: quote({ priceHuf: 4000 * 1.02 }) }).setUpdate).not.toBeNull();
    expect(run({ ...stored, shopA: quote({ price: 10 * 1.02 }) }).setUpdate).not.toBeNull();
  });

  it('counts both amounts moving as a changed price, however small', () => {
    expect(
      run({ ...stored, shopA: quote({ price: 10.05, priceHuf: 4020 }) }).setUpdate
    ).not.toBeNull();
  });

  it('counts a changed shop, link, title, image or Clubcard offer', () => {
    for (const over of [
      { store: 'Other shop' },
      { url: 'https://a/p/other' },
      { title: 'LEGO Castle 10305' },
      { image: 'https://a/i.png' },
      { clubcardPrice: 8, clubcardPriceHuf: 3200, clubcardUntil: '2026-12-08T23:00:00.000Z' },
    ]) {
      expect(run({ ...stored, shopA: quote(over) }).setUpdate).not.toBeNull();
    }
    // a stored null is the same as no field
    const withNull = { ...stored, shopA: { ...quote(), title: null } } as unknown as MarketPrices;
    expect(
      priceRefreshWrites({ ...castle, marketPrices: withNull }, stored, sources, '2026-12-02', 1)
        .setUpdate
    ).toBeNull();
  });

  it('counts the error flag changing, but not staying as it was', () => {
    expect(run({ ...stored, error: true }).setUpdate).not.toBeNull();
    const failed: MarketPrices = { exchangeRate: 400, error: true };
    expect(
      priceRefreshWrites(
        { ...castle, marketPrices: failed },
        { error: true },
        sources,
        '2026-12-02',
        1
      ).setUpdate
    ).toBeNull();
    // an `error: false` is no error
    expect(run({ ...stored, error: false }).setUpdate).toBeNull();
  });

  it('always writes a name or image that fills a placeholder', () => {
    const found: MarketPrices = {
      exchangeRate: 400,
      shopA: quote({ title: 'LEGO® 633412 - Gaming állvány', image: 'https://a/i.png' }),
    };
    const set = { name: '633412', setNumber: '633412', productImage: null, marketPrices: found };
    const { setUpdate } = priceRefreshWrites(set, found, sources, '2026-12-02', 5);
    expect(setUpdate).toMatchObject({ productImage: 'https://a/i.png', lastPricesRefreshTime: 5 });
    expect(setUpdate?.name).toBeTruthy();
  });

  it('with stamp, an unchanged set gets only the run time; a changed one gets everything', () => {
    const same: MarketPrices = { exchangeRate: 400, shopA: quote(), shopB: quote({ price: 5 }) };
    expect(run(same, { stamp: true }).setUpdate).toEqual({ lastPricesRefreshTime: 777 });
    expect(run(same, { stamp: false }).setUpdate).toBeNull();
    const changed = run({ ...same, shopA: quote({ price: 9, priceHuf: 3600 }) }, { stamp: true });
    expect(Object.keys(changed.setUpdate ?? {}).sort()).toEqual([
      'lastPricesRefreshTime',
      'marketPrices',
    ]);
  });

  it('compares the prices it would store: a desktop-only quote kept from the stored prices is no change', () => {
    const tesco: PriceSource = {
      ...source('tesco'),
      urlTemplate: 'https://bevasarlas.tesco.hu/shop/hu-HU/search?query={setNumber}',
      currency: 'HUF',
    };
    const tescoQuote = quote({ price: 19990, priceHuf: 19990 });
    const held: MarketPrices = { exchangeRate: 400, shopA: quote(), tesco: tescoQuote };
    const set = { ...castle, marketPrices: held };
    // the website found only shopA: tesco's last quote stays, nothing differs
    const result = priceRefreshWrites(
      set,
      { exchangeRate: 401, shopA: quote() },
      [source('shopA'), tesco],
      '2026-12-02',
      9,
      held
    );
    expect(result.setUpdate).toBeNull();
    expect(result.historyEntry.tescoPrice).toBeUndefined();
  });
});

describe('marketPricesDiffer', () => {
  it('is false for the same quotes and true when nothing is stored', () => {
    const prices: MarketPrices = { exchangeRate: 1, a: { price: 1, priceHuf: 1 } };
    expect(marketPricesDiffer(prices, { ...prices })).toBe(false);
    expect(marketPricesDiffer(undefined, prices)).toBe(true);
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

describe('batchRefreshPlan: Update All and the strip run one path (LT.REFRESH-STRIP.429)', () => {
  const planned = { id: 'p1', status: 'planned' as const };
  const purchased = { id: 'o1', status: 'ordered' as const };
  const planned2 = { id: 'p2', status: 'planned' as const };
  const sets = [planned, purchased, planned2];
  const ids = (list: { id: string }[]) => list.map((s) => s.id);

  it('Update All: details for every target, prices for the planned ones, all handed to a PC', () => {
    const plan = batchRefreshPlan(sets, false);
    expect(ids(plan.detailTargets)).toEqual(['p1', 'o1', 'p2']);
    expect(ids(plan.priceTargets)).toEqual(['p1', 'p2']);
    expect(ids(plan.delegated)).toEqual(['p1', 'o1', 'p2']);
    expect(plan.runnable).toBe(true);
  });

  it('the strip (prices only): no details phase, only planned sets priced and handed on', () => {
    const plan = batchRefreshPlan(sets, true);
    expect(plan.detailTargets).toEqual([]);
    expect(ids(plan.priceTargets)).toEqual(['p1', 'p2']);
    expect(ids(plan.delegated)).toEqual(['p1', 'p2']);
    expect(plan.runnable).toBe(true);
  });

  it('a prices-only run over purchased sets alone has nothing to read, so it does not start', () => {
    expect(batchRefreshPlan([purchased], true).runnable).toBe(false);
    expect(batchRefreshPlan([], true).runnable).toBe(false);
  });

  it('Update All over purchased sets alone still runs (their details refresh), with no price phase', () => {
    const plan = batchRefreshPlan([purchased], false);
    expect(plan.runnable).toBe(true);
    expect(plan.priceTargets).toEqual([]);
    expect(batchRefreshPlan([], false).runnable).toBe(false);
  });
});
