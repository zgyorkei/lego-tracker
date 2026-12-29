import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createAlzaMemory } from './alza.js';
import {
  isBlockedHost,
  isPrivateIp,
  isAllowedImageUrl,
  assertSafeOutboundUrl,
  mapWithConcurrency,
  isValidSetNumber,
  isValidIsoDate,
  normalizeBrickLinkCurrency,
  convertToHuf,
  decodeFirestoreFields,
  isValidPlannedListToken,
  isIncompleteLotDescription,
  pickCheapestNewLot,
  parseBricksetSetPage,
  parseLegoProductPage,
  parseBricksetMinifigs,
  parseBricksetSeriesSearch,
  registerApiRoutes,
  builtInQuotes,
  createBuiltInShops,
  shopQuotes,
  type BuiltInShop,
} from './server-api.js';
import { scraperUnavailable } from './scraperErrors.js';

describe('page parsers', () => {
  it('reads a Brickset set page', () => {
    const html = `<h1>31393 Grey Wolf</h1><a class="highslide"><img src="https://images.brickset.com/sets/images/31393-1.jpg"></a>
      <dl><dt>RRP</dt><dd>$49.99, €44.99</dd></dl>`;
    expect(parseBricksetSetPage(html)).toEqual({
      name: 'Grey Wolf',
      image: 'https://images.brickset.com/sets/images/31393-1.jpg',
      priceEur: 44.99,
      theme: '',
    });
  });

  describe('the Brickset theme (LT.THEME-FILTER)', () => {
    // The details list as brickset.com/sets/<n>-1 has it (checked live 25 Dec 2026).
    const details = (rows: string) => `<h1>1 Name</h1><dl>${rows}</dl>`;

    it('reads the Theme, not the Theme group before it', () => {
      const html = details(
        '<dt>Theme group</dt><dd>Licensed</dd>' +
          '<dt>Theme</dt><dd><a href="/sets/theme-Star-Wars">Star Wars</a></dd>' +
          '<dt>Subtheme</dt><dd><a href="/sets/subtheme-Ultimate-Collector-Series">Ultimate Collector Series</a></dd>'
      );
      expect(parseBricksetSetPage(html).theme).toBe('Star Wars');
    });

    it('merges DC and Batman into one theme', () => {
      const html = details(
        '<dt>Theme group</dt><dd>Licensed</dd>' +
          '<dt>Theme</dt><dd><a>DC Comics Super Heroes</a></dd>' +
          '<dt>Subtheme</dt><dd><a>Batman Returns</a></dd>'
      );
      expect(parseBricksetSetPage(html).theme).toBe('DC / Batman');
      expect(parseBricksetSetPage(details('<dt>Theme</dt><dd><a>Batman</a></dd>')).theme).toBe(
        'DC / Batman'
      );
    });

    it('files Creator 3-in-1 on its own, which Brickset shows only as the subtheme', () => {
      const html = details(
        '<dt>Theme group</dt><dd>Modern day</dd>' +
          '<dt>Theme</dt><dd><a>Creator</a></dd>' +
          '<dt>Subtheme</dt><dd><a>3 in 1</a></dd>'
      );
      expect(parseBricksetSetPage(html).theme).toBe('Creator 3-in-1');
      const other = details(
        '<dt>Theme</dt><dd><a>Creator</a></dd><dt>Subtheme</dt><dd>Vehicles</dd>'
      );
      expect(parseBricksetSetPage(other).theme).toBe('Creator');
    });

    it('keeps the other themes as Brickset names them', () => {
      for (const name of ['Ideas', 'Speed Champions', 'Icons', 'Technic']) {
        expect(parseBricksetSetPage(details(`<dt>Theme</dt><dd><a>${name}</a></dd>`)).theme).toBe(
          name
        );
      }
    });

    it('is empty when the page has no Theme row, or only a Theme group', () => {
      expect(parseBricksetSetPage('<h1>1 Name</h1>').theme).toBe('');
      expect(parseBricksetSetPage(details('<dt>Theme group</dt><dd>Licensed</dd>')).theme).toBe('');
      expect(parseBricksetSetPage(details('<dt>Subtheme</dt><dd>3 in 1</dd>')).theme).toBe('');
    });
  });

  it('treats Brickset\'s "{?}" placeholder as no name', () => {
    expect(parseBricksetSetPage('<h1>30750 {?}</h1>').name).toBe('');
    // Items Brickset has no name for at all are titled with the bare number.
    expect(parseBricksetSetPage('<h1>633412-1</h1>').name).toBe('');
  });

  it('reads a LEGO.com price from the price span, then meta, then JSON-LD', () => {
    expect(
      parseLegoProductPage('<h1>Farkas</h1><span data-test="product-price">14 999 Ft</span>')
        .priceHuf
    ).toBe(14999);
    expect(
      parseLegoProductPage('<meta property="product:price:amount" content="15999">').priceHuf
    ).toBe(15999);
    const ld = `<h1 data-test="product-overview-name">Grey Wolf</h1><meta property="og:image" content="https://x/img.png">
      <script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","price":"16999","priceCurrency":"HUF"}}</script>`;
    expect(parseLegoProductPage(ld)).toEqual({
      name: 'Grey Wolf',
      priceHuf: 16999,
      image: 'https://x/img.png',
      isProduct: true,
      theme: '',
    });
  });

  it("does not take LEGO.com's not-found page for a product", () => {
    // Leaked and unannounced sets land on this page; its h1 is not a set name.
    const notFound = '<h1>OH BRICKS!</h1><meta property="og:image" content="https://x/404.png">';
    expect(parseLegoProductPage(notFound)).toEqual({
      name: '',
      priceHuf: 0,
      image: null,
      isProduct: false,
      theme: '',
    });
    const listedNoPrice =
      '<link rel="canonical" href="https://www.lego.com/hu-hu/product/retired-set-12345"><h1>Retired Set</h1>';
    expect(parseLegoProductPage(listedNoPrice)).toMatchObject({
      name: 'Retired Set',
      priceHuf: 0,
      isProduct: true,
    });
  });

  it('reads Brickset minifigure lists', () => {
    const inSet = `<article class="set"><h1><a href="/minifigs/sw1234/cobb-vanth">Cobb <b>Vanth</b></a></h1><img src="https://img/fig.jpg"></article>`;
    expect(parseBricksetMinifigs(inSet)).toEqual([
      { id: 'sw1234', name: 'Cobb Vanth', image: 'https://img/fig.jpg' },
    ]);

    const series = `<div class="set"><h1><a href="/sets/71055-2/Bat"><span>71055-2:</span>71055: Bat Costume Fan</a></h1><img src="https://img/small/a.jpg"></div>
      <div class="set"><h1><a href="/sets/71055-0/Box">71055: Sealed Box</a></h1></div>`;
    expect(parseBricksetSeriesSearch(series, '71055')).toEqual([
      { id: '71055-2', name: 'Bat Costume Fan', image: 'https://img/images/a.jpg' },
    ]);
  });
});

describe('isIncompleteLotDescription', () => {
  // Real descriptions from 75437's New listings.
  it.each([
    'no minifigures or their accessories',
    'Speeder only.',
    'Great condition (no box)\nNo Minifigures ONLY speeder',
    'Without minifigs',
    'Ohne Minifiguren',
    'Incomplete, 3 parts missing',
  ])('flags %j', (desc) => {
    expect(isIncompleteLotDescription(desc)).toBe(true);
  });

  it.each([
    '',
    'Sealed, box has minor dents',
    'Only opened for inventory',
    'no box, bags sealed',
    'New, complete with instructions',
  ])('keeps %j', (desc) => {
    expect(isIncompleteLotDescription(desc)).toBe(false);
  });
});

describe('pickCheapestNewLot', () => {
  // HUF per EUR and USD per EUR, in the frankfurter from=EUR shape.
  const rates = { HUF: 400, USD: 1.1, EUR: 1 };

  it('skips incomplete, unstated, used and mislabelled lots', () => {
    const best = pickCheapestNewLot(
      [
        {
          codeNew: 'N',
          codeComplete: 'B',
          strDesc: 'no minifigures',
          mDisplaySalePrice: 'HUF 2,031.27',
        },
        {
          codeNew: 'N',
          codeComplete: 'C',
          strDesc: 'No Minifigures ONLY speeder',
          mDisplaySalePrice: 'HUF 2,566.22',
        },
        { codeNew: 'N', codeComplete: 'X', strDesc: '', mDisplaySalePrice: 'HUF 2,600.00' },
        { codeNew: 'U', codeComplete: 'C', strDesc: '', mDisplaySalePrice: 'HUF 2,700.00' },
        { codeNew: 'N', codeComplete: 'S', strDesc: '', mDisplaySalePrice: 'HUF 6,802.56' },
        { codeNew: 'N', codeComplete: 'C', strDesc: 'no box', mDisplaySalePrice: 'HUF 7,100.00' },
      ],
      rates
    );
    expect(best).toEqual({ huf: 6802.56, completeness: 'S' });
  });

  it('compares across display currencies in HUF', () => {
    const best = pickCheapestNewLot(
      [
        { codeNew: 'N', codeComplete: 'S', mDisplaySalePrice: 'EUR 20.00' }, // 8000 HUF
        { codeNew: 'N', codeComplete: 'C', mDisplaySalePrice: 'US $11.00' }, // 4000 HUF
      ],
      rates
    );
    expect(best?.completeness).toBe('C');
    expect(best?.huf).toBeCloseTo(4000);
  });

  it('returns null when nothing qualifies', () => {
    expect(
      pickCheapestNewLot(
        [{ codeNew: 'N', codeComplete: 'B', mDisplaySalePrice: 'HUF 1.00' }],
        rates
      )
    ).toBeNull();
    expect(pickCheapestNewLot([], rates)).toBeNull();
  });
});

describe('isValidPlannedListToken', () => {
  it('accepts a generated 24-char hex token', () => {
    expect(isValidPlannedListToken('0123456789abcdef01234567')).toBe(true);
  });

  it.each(['', 'short', '../../sets/abc0123456789', 'a'.repeat(129), 'abc%2F0123456789abcd'])(
    'rejects %s',
    (token) => {
      expect(isValidPlannedListToken(token)).toBe(false);
    }
  );
});

describe('decodeFirestoreFields', () => {
  it('decodes nested REST values into plain JSON', () => {
    const decoded = decodeFirestoreFields({
      title: { stringValue: 'Planned sets' },
      sets: {
        arrayValue: {
          values: [
            {
              mapValue: {
                fields: {
                  setNumber: { stringValue: '10305' },
                  quantity: { integerValue: '2' },
                  legoPriceHuf: { doubleValue: 129990.5 },
                  releaseDate: { nullValue: null },
                  prices: { arrayValue: {} },
                },
              },
            },
          ],
        },
      },
      flag: { booleanValue: true },
    });

    expect(decoded).toEqual({
      title: 'Planned sets',
      sets: [
        { setNumber: '10305', quantity: 2, legoPriceHuf: 129990.5, releaseDate: null, prices: [] },
      ],
      flag: true,
    });
  });

  it('returns an empty object for missing fields', () => {
    expect(decodeFirestoreFields(undefined)).toEqual({});
  });
});

describe('isBlockedHost', () => {
  it.each([
    'localhost',
    'foo.localhost',
    '127.0.0.1',
    '10.1.2.3',
    '192.168.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '169.254.169.254', // cloud metadata
    '0.0.0.0',
    '::1',
  ])('blocks %s', (host) => {
    expect(isBlockedHost(host)).toBe(true);
  });

  it.each(['bricklink.com', 'www.lego.com', '8.8.8.8', '172.32.0.1', '11.0.0.1'])(
    'allows %s',
    (host) => {
      expect(isBlockedHost(host)).toBe(false);
    }
  );
});

describe('isPrivateIp', () => {
  it('treats IPv4-mapped private addresses as private', () => {
    expect(isPrivateIp('::ffff:127.0.0.1', 6)).toBe(true);
    expect(isPrivateIp('::ffff:10.0.0.1', 6)).toBe(true);
  });

  it('blocks IPv6 loopback, unique-local and link-local', () => {
    expect(isPrivateIp('::1', 6)).toBe(true);
    expect(isPrivateIp('fd00::1', 6)).toBe(true);
    expect(isPrivateIp('fe80::1', 6)).toBe(true);
  });

  it('allows public IPv6', () => {
    expect(isPrivateIp('2606:4700:4700::1111', 6)).toBe(false);
  });
});

describe('isAllowedImageUrl', () => {
  it('allows the image CDN hosts and their subdomains', () => {
    expect(isAllowedImageUrl(new URL('https://www.lego.com/a.jpg'))).toBe(true);
    expect(isAllowedImageUrl(new URL('https://img.brickset.com/a.jpg'))).toBe(true);
  });

  it('rejects look-alike hosts that merely end with the suffix text', () => {
    expect(isAllowedImageUrl(new URL('https://evil-lego.com/a.jpg'))).toBe(false);
    expect(isAllowedImageUrl(new URL('https://lego.com.evil.net/a.jpg'))).toBe(false);
  });

  it('rejects non-HTTP protocols', () => {
    expect(isAllowedImageUrl(new URL('file:///etc/passwd'))).toBe(false);
  });
});

describe('assertSafeOutboundUrl', () => {
  it('rejects non-HTTP schemes', async () => {
    await expect(assertSafeOutboundUrl('file:///etc/passwd')).rejects.toThrow(/protocol/i);
    await expect(assertSafeOutboundUrl('gopher://x/1')).rejects.toThrow(/protocol/i);
  });

  it('rejects the cloud metadata endpoint and loopback', async () => {
    await expect(assertSafeOutboundUrl('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(
      /blocked host/i
    );
    await expect(assertSafeOutboundUrl('http://127.0.0.1:3000/')).rejects.toThrow(/blocked host/i);
    await expect(assertSafeOutboundUrl('http://localhost/admin')).rejects.toThrow(/blocked host/i);
  });

  it('rejects malformed input', async () => {
    await expect(assertSafeOutboundUrl('not a url')).rejects.toThrow(/invalid url/i);
  });

  it('accepts an ordinary public https URL', async () => {
    const parsed = await assertSafeOutboundUrl('https://www.bricklink.com/catalogPG.asp?S=1-1');
    expect(parsed.hostname).toBe('www.bricklink.com');
  });
});

describe('mapWithConcurrency', () => {
  it('preserves input order in the results', async () => {
    const out = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => n * 2);
    expect(out).toEqual([2, 4, 6, 8, 10]);
  });

  it('never exceeds the concurrency limit', async () => {
    let inFlight = 0;
    let peak = 0;
    await mapWithConcurrency(
      Array.from({ length: 20 }, (_, i) => i),
      3,
      async () => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 1));
        inFlight--;
      }
    );
    expect(peak).toBeLessThanOrEqual(3);
  });

  it('handles an empty list', async () => {
    expect(await mapWithConcurrency([], 5, async (x) => x)).toEqual([]);
  });
});

describe('input validation', () => {
  it.each(['10305', '75192-1', 'abc123'])('accepts set number %s', (v) => {
    expect(isValidSetNumber(v)).toBe(true);
  });

  it.each([
    '',
    '-leading-dash',
    'has space',
    '../../etc/passwd',
    'a'.repeat(21),
    '10305&foo=bar',
    123 as unknown as string,
  ])('rejects set number %s', (v) => {
    expect(isValidSetNumber(v)).toBe(false);
  });

  it('accepts real ISO dates and rejects junk', () => {
    expect(isValidIsoDate('2024-01-31')).toBe(true);
    expect(isValidIsoDate('2024-1-5')).toBe(false);
    expect(isValidIsoDate('latest')).toBe(false);
    expect(isValidIsoDate('../../secrets')).toBe(false);
    expect(isValidIsoDate('2024-13-45')).toBe(false);
  });
});

describe('BrickLink currency normalisation', () => {
  it.each([
    ['HUF', 'HUF'],
    ['US $', 'USD'],
    ['$', 'USD'],
    ['EUR', 'EUR'],
  ])('maps %s to %s', (raw, expected) => {
    expect(normalizeBrickLinkCurrency(raw)).toBe(expected);
  });

  it('returns null for unrecognised tokens', () => {
    expect(normalizeBrickLinkCurrency('')).toBeNull();
    expect(normalizeBrickLinkCurrency('???')).toBeNull();
  });
});

describe('convertToHuf', () => {
  const rates = { HUF: 400, USD: 1.1, EUR: 1 };

  it('passes HUF through untouched', () => {
    expect(convertToHuf(1000, 'HUF', rates)).toBe(1000);
  });

  it('converts via EUR', () => {
    // 11 USD -> 10 EUR -> 4000 HUF
    expect(convertToHuf(11, 'USD', rates)).toBeCloseTo(4000);
  });

  it('returns null for a currency missing from the rate table', () => {
    expect(convertToHuf(10, 'XYZ', rates)).toBeNull();
  });
});

describe('built-in shop quotes', () => {
  const rates = { HUF: 400 };
  const fakeShop = (store: string, prices: Record<string, number>, asked: string[] = []) => ({
    store,
    budgetMs: null,
    lookup: async (setNumber: string) => {
      asked.push(setNumber);
      const price = prices[setNumber];
      return price ? { url: `https://${store}/${setNumber}`, price } : null;
    },
  });

  it('quotes in forints, with the euro price from the rate, and skips sets the shop lacks', async () => {
    const quotes = await shopQuotes(fakeShop('shop.hu', { '75461': 32490 }), ['75461', '1'], rates);
    expect(quotes).toEqual({
      '75461': {
        price: 32490,
        priceHuf: 32490,
        priceEur: 32490 / 400,
        store: 'shop.hu',
        url: 'https://shop.hu/75461',
      },
    });
  });

  it('carries a Clubcard price beside the regular one, in forints', async () => {
    const shop: BuiltInShop = {
      store: 'Tesco',
      budgetMs: null,
      lookup: async () => ({
        url: 'https://bevasarlas.tesco.hu/shop/hu-HU/products/100895194',
        price: 19990,
        clubcardPrice: 13990,
        clubcardUntil: '2026-12-08T23:00:00.000Z',
      }),
    };
    const quotes = await builtInQuotes([{ id: 'tesco' }], ['10370'], rates, { tesco: shop });
    expect(quotes['10370'].tesco).toEqual({
      price: 19990,
      priceHuf: 19990,
      priceEur: 19990 / 400,
      store: 'Tesco',
      url: 'https://bevasarlas.tesco.hu/shop/hu-HU/products/100895194',
      clubcardPrice: 13990,
      clubcardPriceHuf: 13990,
      clubcardUntil: '2026-12-08T23:00:00.000Z',
    });
  });

  it('stops at the first failed check, never throwing', async () => {
    const asked: string[] = [];
    const shop: BuiltInShop = {
      store: 'down.hu',
      budgetMs: null,
      lookup: async (setNumber) => {
        asked.push(setNumber);
        throw new Error('down.hu answered 503');
      },
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await shopQuotes(shop, ['1', '2'], rates)).toEqual({});
    } finally {
      warn.mockRestore();
    }
    expect(asked).toEqual(['1']);
  });

  it('starts no lookup once the budget is spent', async () => {
    const asked: string[] = [];
    const shop = { ...fakeShop('slow.hu', {}, asked), budgetMs: 0 };
    expect(await shopQuotes(shop, ['1'], rates)).toEqual({});
    expect(asked).toEqual([]);
  });

  it('reads each named shop once and gives its quote to every source that names it', async () => {
    const asked: string[] = [];
    const shops = {
      kocka: fakeShop('kocka.hu', { '10370': 30000 }),
      kockaaruhaz: fakeShop('kockaaruhaz.hu', { '10370': 28990 }, asked),
    };
    const sources = [
      { id: 'kockaaruhaz', urlTemplate: 'https://www.kockaaruhaz.hu/kereses?q={setNumber}' },
      { id: 'mine', urlTemplate: 'https://kockaaruhaz.hu/kereses?search_keywords={setNumber}' },
      { id: 'bricklink', urlTemplate: 'https://www.bricklink.com/v2/catalog/{setNumber}' },
      { id: 'amazon', urlTemplate: 'https://www.amazon.de/s?k={setNumber}' },
      null,
      'kocka',
    ];
    const quotes = await builtInQuotes(sources, ['10370', '10370'], rates, shops);
    expect(Object.keys(quotes)).toEqual(['10370']);
    expect(Object.keys(quotes['10370'])).toEqual(['kockaaruhaz', 'mine']);
    expect(quotes['10370'].mine).toMatchObject({ price: 28990, store: 'kockaaruhaz.hu' });
    expect(asked).toEqual(['10370']);
  });

  it('leaves out a shop this server has no lookup for', async () => {
    const quotes = await builtInQuotes([{ id: 'kocka' }], ['10370'], rates, {});
    expect(quotes).toEqual({});
  });

  describe('createBuiltInShops', () => {
    it('has the two plain-HTTP shops on the web, with the time budget, and no Tesco', () => {
      const shops = createBuiltInShops();
      expect(Object.keys(shops).sort()).toEqual(['kocka', 'kockaaruhaz']);
      expect(shops.kocka?.budgetMs).toBe(40_000);
      expect(shops.kockaaruhaz?.budgetMs).toBe(40_000);
      expect(shops.kockaaruhaz?.store).toBe('kockaaruhaz.hu');
    });

    it('has no Tesco for a scraper with no fresh session, and no time budget', () => {
      const shops = createBuiltInShops({ scrapePrice: async () => null });
      expect(Object.keys(shops).sort()).toEqual(['kocka', 'kockaaruhaz']);
      expect(shops.kocka?.budgetMs).toBeNull();
    });

    it('reads Tesco through the scraper fresh session, one search page per set', async () => {
      const urls: string[] = [];
      const shops = createBuiltInShops({
        scrapePrice: async () => null,
        fetchFreshPageHtml: async (url) => {
          urls.push(url);
          return '<html><title>Tesco</title></html>';
        },
      });
      expect(shops.tesco?.store).toBe('Tesco');
      expect(shops.tesco?.budgetMs).toBeNull();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        // A page with none of the shop's product data is a refusal: no quote, never a throw.
        expect(await builtInQuotes([{ id: 'tesco' }], ['10370'], rates, shops)).toEqual({});
      } finally {
        warn.mockRestore();
      }
      expect(urls).toEqual(['https://bevasarlas.tesco.hu/shop/hu-HU/search?query=10370']);
    });

    // A one-card listing in the shop's markup, with no pager (so the read ends at once).
    const alzaListing = (code: string, price: string, stock: string) =>
      `<div id="lblNumberItem">1</div><div class="box browsingitem" data-code="${code}">` +
      `<a class="name browsinglink" href="/jatekok/lego-technic-d1.htm">LEGO® Technic ${code.slice(2)} Auto</a>` +
      `<span class="js-price-box__primary-price__value">${price}</span>` +
      `<span class="avlVal">${stock}</span></div>`;

    it('has alza.hu only for a scraper with a browser, never on the web', () => {
      expect(createBuiltInShops().alza).toBeUndefined();
      expect(createBuiltInShops({ scrapePrice: async () => null }).alza).toBeUndefined();
      const shops = createBuiltInShops({
        scrapePrice: async () => null,
        fetchPageHtml: async () => null,
      });
      expect(Object.keys(shops).sort()).toEqual(['alza', 'kocka', 'kockaaruhaz']);
      expect(shops.alza?.store).toBe('alza.hu');
      expect(shops.alza?.budgetMs).toBeNull();
      expect(shops.tesco).toBeUndefined();
    });

    it('reads alza.hu through the scraper browser: one listing read for a batch, the exact set only', async () => {
      const urls: string[] = [];
      const scraper = {
        scrapePrice: async () => null,
        fetchPageHtml: async (url: string) => {
          urls.push(url);
          return alzaListing('LO42143', '125&nbsp;850&nbsp;Ft', 'Raktáron');
        },
      };
      const shops = createBuiltInShops(scraper);
      const quotes = await builtInQuotes(
        [
          { id: 'alza' },
          { id: 'mine', urlTemplate: 'https://www.alza.hu/search.htm?exps={setNumber}' },
        ],
        ['42143', '4214', '10497'],
        rates,
        shops
      );
      expect(Object.keys(quotes)).toEqual(['42143']);
      expect(quotes['42143'].alza).toMatchObject({
        price: 125850,
        priceHuf: 125850,
        store: 'alza.hu',
        url: 'https://www.alza.hu/jatekok/lego-technic-d1.htm',
      });
      expect(quotes['42143'].mine).toMatchObject({ price: 125850, store: 'alza.hu' });
      expect(urls).toEqual(['https://www.alza.hu/jatekok/lego/18851136.htm']);
      // the same scraper keeps one reader, so a later batch reads no page again
      await builtInQuotes([{ id: 'alza' }], ['42143'], rates, createBuiltInShops(scraper));
      expect(urls).toHaveLength(1);
    });

    it('reads a remembered alza.hu product page alone, not the listing, and remembers what the listing finds', async () => {
      const productUrl =
        'https://www.alza.hu/jatekok/lego-technic-42143-ferrari-daytona-sp3-d7304039.htm';
      const productHtml = readFileSync(
        fileURLToPath(new URL('./fixtures/alza/product-sale-42143.html', import.meta.url)),
        'utf8'
      );
      const urls: string[] = [];
      const scraper = {
        scrapePrice: async () => null,
        fetchPageHtml: async (url: string) => {
          urls.push(url);
          return url === productUrl
            ? productHtml
            : alzaListing('LO10497', '19&nbsp;990&nbsp;Ft', 'Raktáron');
        },
      };
      const alzaMemory = createAlzaMemory();
      alzaMemory.remember('42143', productUrl);
      const shops = createBuiltInShops(scraper, { alzaMemory });
      const quotes = await builtInQuotes([{ id: 'alza' }], ['42143'], rates, shops);
      expect(quotes['42143'].alza).toMatchObject({
        price: 125850,
        store: 'alza.hu',
        url: productUrl,
      });
      // the one product page, never the 39-page listing
      expect(urls).toEqual([productUrl]);

      // a set the memory does not know is found in the listing, and then remembered
      const other = await builtInQuotes([{ id: 'alza' }], ['10497'], rates, shops);
      expect(other['10497'].alza).toMatchObject({ price: 19990, store: 'alza.hu' });
      expect(urls).toEqual([productUrl, 'https://www.alza.hu/jatekok/lego/18851136.htm']);
      expect(alzaMemory.get('10497')).toBe('https://www.alza.hu/jatekok/lego-technic-d1.htm');
    });

    it('gives no alza.hu quote for a set that is out of stock or a refused page, never throwing', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const soldOut = createBuiltInShops({
          scrapePrice: async () => null,
          fetchPageHtml: async () =>
            alzaListing('LO42143', '125&nbsp;850&nbsp;Ft', 'Pillanatnyilag nem elérhető'),
        });
        expect(await builtInQuotes([{ id: 'alza' }], ['42143'], rates, soldOut)).toEqual({});
        const challenge = createBuiltInShops({
          scrapePrice: async () => null,
          fetchPageHtml: async () => '<html><title>Just a moment...</title></html>',
        });
        expect(await builtInQuotes([{ id: 'alza' }], ['42143'], rates, challenge)).toEqual({});
      } finally {
        warn.mockRestore();
      }
    });
  });
});

describe('GET /api/planned-sets/:token', () => {
  const TOKEN = 'a'.repeat(24);

  async function withServer(run: (base: string) => Promise<void>) {
    const app = express();
    registerApiRoutes(app, { rateLimit: false });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
      await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    } finally {
      server.close();
    }
  }

  it('404s a malformed token before asking Firestore anything, with CORS open', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/planned-sets/short`);
      expect(res.status).toBe(404);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
    });
  });

  it("answers the browser's Private Network Access preflight", async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/planned-sets/${TOKEN}`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://budget.example.com',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Private-Network': 'true',
        },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get('access-control-allow-private-network')).toBe('true');
      expect(res.headers.get('access-control-allow-methods')).toBe('GET');
    });
  });
});

describe('GET /api/lego/:setNumber when the desktop browser fails', () => {
  // LEGO.com is read through the browser first, so the stub's rejection comes before any network request.
  async function withScraper(
    fetchPageHtml: () => Promise<string | null>,
    run: (base: string) => Promise<void>
  ) {
    const app = express();
    registerApiRoutes(app, {
      rateLimit: false,
      scraper: { scrapePrice: async () => null, fetchPageHtml },
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
      await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    } finally {
      server.close();
    }
  }

  it('answers 503 with the reason when the browser did not start, at once rather than never', async () => {
    let asked = 0;
    const reason = 'The desktop browser did not start: Timeout 60000ms exceeded.';
    await withScraper(
      async () => {
        asked += 1;
        throw scraperUnavailable(reason);
      },
      async (base) => {
        const res = await fetch(`${base}/api/lego/99992`, { signal: AbortSignal.timeout(10_000) });
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ error: reason, scraperUnavailable: true });
      }
    );
    // the first page failed: no further page was asked for
    expect(asked).toBe(1);
  });

  it('answers 500 for any other failure of the lookup, instead of leaving the request open', async () => {
    await withScraper(
      async () => {
        throw new Error('page crashed');
      },
      async (base) => {
        const res = await fetch(`${base}/api/lego/99992`, { signal: AbortSignal.timeout(10_000) });
        expect(res.status).toBe(500);
        expect(await res.json()).toEqual({ error: 'Set info lookup failed: page crashed' });
      }
    );
  });
});
