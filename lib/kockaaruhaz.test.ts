import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createKockaAruhaz,
  parseSearchPage,
  searchUrl,
  type KockaAruhazOptions,
  type KockaAruhazRequestInit,
} from './kockaaruhaz';

// Saved from what www.kockaaruhaz.hu answered (2026-12-01), trimmed to the product list; no cookies.
const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/kockaaruhaz/${name}`, import.meta.url)), 'utf8');
const darthVader = fixture('search-75461.html');
const onSale = fixture('search-30700.html');
const noResults = fixture('search-none.html');
const damagedBox = fixture('home-damaged-box.html');

const PRODUCT_75461 =
  'https://www.kockaaruhaz.hu/lego/lego-star-wars/75461-lego-star-wars-nagy-meretu-darth-vader-minifigura-75461.html';

describe('searchUrl', () => {
  it('is the shop search the source template names, a plain GET', () => {
    expect(searchUrl('75461')).toBe('https://www.kockaaruhaz.hu/kereses?search_keywords=75461');
  });
});

describe('parseSearchPage', () => {
  it('reads the set card: its current price in forints and its product page', () => {
    expect(parseSearchPage(darthVader, '75461')).toEqual({
      url: PRODUCT_75461,
      price: 32490,
      currency: 'HUF',
    });
  });

  it('accepts a tracker set number with a variant suffix', () => {
    expect(parseSearchPage(darthVader, '75461-1')?.price).toBe(32490);
  });

  it('reads the sale price, not the old one shown beside it', () => {
    // The card shows "1 990 Ft" struck through and "1 190 Ft" in the same element.
    expect(onSale).toContain('sale_original_price');
    expect(parseSearchPage(onSale, '30700')?.price).toBe(1190);
  });

  it('finds nothing on a search without results', () => {
    expect(parseSearchPage(noResults, '99999991')).toBeNull();
  });

  it('wants exactly the set number, never a damaged-box copy or a longer number', () => {
    expect(parseSearchPage(damagedBox, '76424')).toBeNull();
    expect(parseSearchPage(darthVader, '7546')).toBeNull();
    expect(parseSearchPage(darthVader, '754610')).toBeNull();
  });

  it('skips a card out of stock, of another brand or not in forints', () => {
    const outOfStock = darthVader.replace('schema.org/InStock', 'schema.org/OutOfStock');
    expect(parseSearchPage(outOfStock, '75461')).toBeNull();
    const otherBrand = darthVader.replace('content="LEGO®"', 'content="Cobi"');
    expect(parseSearchPage(otherBrand, '75461')).toBeNull();
    const inEuros = darthVader.replace('content="HUF"', 'content="EUR"');
    expect(parseSearchPage(inEuros, '75461')).toBeNull();
  });

  it('keeps only product pages on the shop itself', () => {
    const elsewhere = darthVader.replace(
      /<link itemprop="url" href="[^"]*"/,
      '<link itemprop="url" href="https://example.com/x.html"'
    );
    expect(parseSearchPage(elsewhere, '75461')).toBeNull();
  });

  it('is null for something that is not a set number', () => {
    expect(parseSearchPage(darthVader, 'abc')).toBeNull();
  });
});

/** A fake shop: answers by address, records every request, never touches the network. */
const fakeShop = (pages: Record<string, { status: number; body: string }>) => {
  const requests: { url: string; init: KockaAruhazRequestInit }[] = [];
  const fetch: KockaAruhazOptions['fetch'] = async (url, init) => {
    requests.push({ url, init });
    const page = pages[url] ?? { status: 404, body: '' };
    return { status: page.status, text: async () => page.body };
  };
  return { fetch, requests };
};

describe('createKockaAruhaz', () => {
  it('reads the search page once per set, as a browser would, with no cookie', async () => {
    const shop = fakeShop({ [searchUrl('75461')]: { status: 200, body: darthVader } });
    const reader = createKockaAruhaz({ fetch: shop.fetch, sleep: async () => {} });
    expect(await reader.lookup('75461-1')).toMatchObject({ price: 32490, url: PRODUCT_75461 });
    expect(shop.requests).toHaveLength(1);
    const { init } = shop.requests[0];
    expect(init).toMatchObject({ method: 'GET', redirect: 'manual' });
    expect(init.headers['User-Agent']).toMatch(/Mozilla\/5\.0/);
    expect(Object.keys(init.headers).map((h) => h.toLowerCase())).not.toContain('cookie');
  });

  it('is null when the shop does not list the set', async () => {
    const shop = fakeShop({ [searchUrl('99999991')]: { status: 200, body: noResults } });
    const reader = createKockaAruhaz({ fetch: shop.fetch, sleep: async () => {} });
    expect(await reader.lookup('99999991')).toBeNull();
  });

  it('fails on any answer but a 200, a redirect included', async () => {
    const shop = fakeShop({ [searchUrl('75461')]: { status: 302, body: '' } });
    const reader = createKockaAruhaz({ fetch: shop.fetch, sleep: async () => {} });
    await expect(reader.lookup('75461')).rejects.toThrow('kockaaruhaz.hu answered 302');
  });

  it('asks nothing for a value that is not a set number', async () => {
    const shop = fakeShop({});
    const reader = createKockaAruhaz({ fetch: shop.fetch, sleep: async () => {} });
    expect(await reader.lookup('../admin')).toBeNull();
    expect(shop.requests).toHaveLength(0);
  });

  it('keeps the pause between requests', async () => {
    let t = 0;
    const waits: number[] = [];
    const shop = fakeShop({
      [searchUrl('75461')]: { status: 200, body: darthVader },
      [searchUrl('30700')]: { status: 200, body: onSale },
    });
    const reader = createKockaAruhaz({
      fetch: shop.fetch,
      now: () => t,
      sleep: async (ms) => {
        waits.push(ms);
        t += ms;
      },
      pauseMs: 1500,
    });
    await Promise.all([reader.lookup('75461'), reader.lookup('30700')]);
    expect(shop.requests.map((r) => r.url)).toEqual([searchUrl('75461'), searchUrl('30700')]);
    expect(waits).toEqual([1500]);
  });
});
