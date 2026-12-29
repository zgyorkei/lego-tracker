import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { orderLike, splitSourcesByPrice } from './sourceOrder';
import type { MarketPrices } from '../types';

// LT.PRICE-ORDER: a set card lists the sources with a price first, the ones with none
// behind them, each group in the order of the source list.
const sources = ['bricklink', 'amazon', 'kocka', 'tesco', 'alza'].map((id) => ({
  id,
  name: id.toUpperCase(),
}));
const quote = (priceHuf: number) => ({
  price: priceHuf,
  priceHuf,
  store: 's',
  url: 'https://s.test',
});
const ids = (list: readonly { id: string }[]) => list.map((s) => s.id);

describe('splitSourcesByPrice', () => {
  it('puts the sources with a price first and keeps the source list order in each group', () => {
    const prices = {
      exchangeRate: 400,
      error: false,
      tesco: quote(100),
      amazon: quote(900),
    } as MarketPrices;
    const { priced, unpriced } = splitSourcesByPrice(sources, prices);
    expect(ids(priced)).toEqual(['amazon', 'tesco']);
    expect(ids(unpriced)).toEqual(['bricklink', 'kocka', 'alza']);
  });

  it('does not sort by price: a dearer source earlier in the list stays earlier', () => {
    const prices = {
      bricklink: quote(90000),
      amazon: quote(10),
      kocka: quote(500),
    } as MarketPrices;
    expect(ids(splitSourcesByPrice(sources, prices).priced)).toEqual([
      'bricklink',
      'amazon',
      'kocka',
    ]);
  });

  it('moves a source forward when its price arrives and back when it goes away', () => {
    let prices = { amazon: quote(900) } as MarketPrices;
    expect(ids(splitSourcesByPrice(sources, prices).priced)).toEqual(['amazon']);

    // a price arrives for kocka (third in the list): it joins the priced group, in list order
    prices = { amazon: quote(900), kocka: quote(800) } as MarketPrices;
    let split = splitSourcesByPrice(sources, prices);
    expect(ids(split.priced)).toEqual(['amazon', 'kocka']);
    expect(ids(split.unpriced)).toEqual(['bricklink', 'tesco', 'alza']);

    // and one for bricklink (first in the list): it takes the first place
    prices = { amazon: quote(900), kocka: quote(800), bricklink: quote(1000) } as MarketPrices;
    split = splitSourcesByPrice(sources, prices);
    expect(ids(split.priced)).toEqual(['bricklink', 'amazon', 'kocka']);

    // amazon's price goes away (a refresh found none): it slides back behind the priced ones
    prices = { kocka: quote(800), bricklink: quote(1000) } as MarketPrices;
    split = splitSourcesByPrice(sources, prices);
    expect(ids(split.priced)).toEqual(['bricklink', 'kocka']);
    expect(ids(split.unpriced)).toEqual(['amazon', 'tesco', 'alza']);
  });

  it('treats metadata keys, a missing entry and a non-quote as no price', () => {
    const prices = {
      exchangeRate: 400,
      error: true,
      amazon: 'oops',
      kocka: null,
      tesco: { price: 1 },
    };
    const { priced, unpriced } = splitSourcesByPrice(sources, prices);
    expect(priced).toEqual([]);
    expect(ids(unpriced)).toEqual(ids(sources));
  });

  it('puts every source in the no-price group when there are no prices at all', () => {
    expect(ids(splitSourcesByPrice(sources, undefined).unpriced)).toEqual(ids(sources));
    expect(ids(splitSourcesByPrice(sources, null).unpriced)).toEqual(ids(sources));
    expect(splitSourcesByPrice([], { amazon: quote(1) })).toEqual({ priced: [], unpriced: [] });
  });

  it('reads own keys only, so a source id like "constructor" is no quote', () => {
    const odd = [{ id: 'constructor', name: 'Odd' }, ...sources];
    const { priced, unpriced } = splitSourcesByPrice(odd, { amazon: quote(5) });
    expect(ids(priced)).toEqual(['amazon']);
    expect(ids(unpriced)).toContain('constructor');
  });

  it('is stable: the same input gives the same order, and the input is not changed', () => {
    const prices = { tesco: quote(1), bricklink: quote(2) } as MarketPrices;
    const before = ids(sources);
    const a = splitSourcesByPrice(sources, prices);
    const b = splitSourcesByPrice(sources, prices);
    expect(ids(a.priced)).toEqual(ids(b.priced));
    expect(ids(a.unpriced)).toEqual(ids(b.unpriced));
    expect(ids(sources)).toEqual(before);
  });
});

describe('orderLike (the order held while the user scrolls the tiles)', () => {
  const priced = sources.slice(0, 4);

  it('keeps the held order, whatever the fresh one is', () => {
    expect(ids(orderLike(priced, ['tesco', 'bricklink', 'kocka', 'amazon']))).toEqual([
      'tesco',
      'bricklink',
      'kocka',
      'amazon',
    ]);
  });

  it('puts a source that was not held after the held ones, in list order', () => {
    expect(ids(orderLike(priced, ['kocka', 'bricklink']))).toEqual([
      'kocka',
      'bricklink',
      'amazon',
      'tesco',
    ]);
  });

  it('drops a held id that is no longer there', () => {
    expect(ids(orderLike(priced.slice(0, 2), ['gone', 'amazon', 'bricklink']))).toEqual([
      'amazon',
      'bricklink',
    ]);
  });

  it('is the fresh order when nothing is held', () => {
    expect(ids(orderLike(priced, []))).toEqual(ids(priced));
  });
});

// SetCard cannot be mounted here, so its source is read (as themeWiring.test.ts does);
// scripts/price-order-check.cjs checks the real card in a browser.
const card = readFileSync(new URL('../components/SetCard.tsx', import.meta.url), 'utf8');

describe('SetCard wiring', () => {
  it('draws the price tiles from the split, never from the plain source list', () => {
    expect(card).toMatch(/splitSourcesByPrice\(\s*priceSources,\s*mergedPrices\s*\)/);
    expect(card).toMatch(/\{pricedShown\.map\(\(source\) =>/);
    expect(card).not.toMatch(/\{priceSources\.map\(\(source\) =>/);
  });

  it('shares one small tile among the sources with no price, after the priced tiles', () => {
    expect(card).toMatch(/\{unpriced\.length > 0 && \(/);
    expect(card).toContain('NO_PRICE_TILE_SIZE');
    expect(card.indexOf('{pricedShown.map(')).toBeLessThan(card.indexOf('{unpriced.length > 0'));
  });

  it('holds the order while the scroller moves, then lets it go', () => {
    expect(card).toContain('onScroll={onTilesScroll}');
    expect(card).toMatch(/heldPricedIds\s*\?\s*orderLike\(priced, heldPricedIds\)\s*:\s*priced/);
    expect(card).toMatch(/setTimeout\(\(\) => setHeldPricedIds\(null\), SCROLL_IDLE_MS\)/);
  });

  it('puts a scroller that was at its start back there when the order of the tiles changes', () => {
    // else the browser re-snaps to the tile it was on and scrolls a new first tile out of sight
    expect(card).toContain('useLayoutEffect(');
    expect(card).toMatch(/tilesAtStart\.current = tiles\.scrollLeft <= 1/);
    expect(card).toMatch(
      /if \(tilesAtStart\.current && tiles\.scrollLeft > 0\) tiles\.scrollLeft = 0/
    );
  });
});
