import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  TescoRefused,
  createTesco,
  parseTescoPage,
  readProductCache,
  tescoProductUrl,
  tescoSearchUrl,
} from './tesco';

// Saved from what bevasarlas.tesco.hu sent the installed Edge (2026-12-01),
// trimmed to the product data; one copy edited, as its header says. No cookies.
const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/tesco/${name}`, import.meta.url)), 'utf8');
const search10370 = fixture('search-10370.html');
const product10370 = fixture('product-100895194.html');
const noClubcard = fixture('search-10370-no-clubcard.html');
const noMatch = fixture('search-75461-none.html');
const refused = fixture('refused.html');

const PRODUCT_10370 = 'https://bevasarlas.tesco.hu/shop/hu-HU/products/100895194';
const DURING = Date.parse('2026-12-01T12:00:00Z');
const AFTER = Date.parse('2026-12-09T00:00:00Z');

/** A page with one product, built like the shop's (for the title rules). */
const pageWith = (title: string, extra: Record<string, unknown> = {}) =>
  `<script type="application/discover+json">${JSON.stringify({
    'mfe-orchestrator': {
      props: {
        apolloCache: {
          'ProductType:1': {
            __typename: 'ProductType',
            id: '1',
            title,
            isForSale: true,
            price: { actual: 9990 },
            promotions: [],
            ...extra,
          },
        },
      },
    },
  })}</script>`;

describe('Tesco addresses', () => {
  it('searches and links on the online shop', () => {
    expect(tescoSearchUrl('10370')).toBe(
      'https://bevasarlas.tesco.hu/shop/hu-HU/search?query=10370'
    );
    expect(tescoProductUrl('100895194')).toBe(PRODUCT_10370);
  });
});

describe('parseTescoPage', () => {
  it('reads a search page: the regular price, and the Clubcard price beside it while it runs', () => {
    expect(parseTescoPage(search10370, '10370', DURING)).toEqual({
      url: PRODUCT_10370,
      price: 19990,
      currency: 'HUF',
      clubcardPrice: 13990,
      clubcardUntil: '2026-12-08T23:00:00.000Z',
    });
  });

  it('reads the product page the same way, from its structured Clubcard price', () => {
    expect(parseTescoPage(product10370, '10370-1', DURING)).toEqual({
      url: PRODUCT_10370,
      price: 19990,
      currency: 'HUF',
      clubcardPrice: 13990,
      clubcardUntil: '2026-12-08T23:00:00.000Z',
    });
  });

  it('has only the regular price on a page without a Clubcard price', () => {
    expect(parseTescoPage(noClubcard, '10370', DURING)).toEqual({
      url: PRODUCT_10370,
      price: 19990,
      currency: 'HUF',
    });
  });

  it('drops a Clubcard price that has ended, or not begun', () => {
    expect(parseTescoPage(search10370, '10370', AFTER)).toEqual({
      url: PRODUCT_10370,
      price: 19990,
      currency: 'HUF',
    });
    expect(
      parseTescoPage(search10370, '10370', Date.parse('2026-11-20T00:00:00Z'))
    ).not.toHaveProperty('clubcardPrice');
  });

  it('finds nothing in a search that matched only near sets and other goods', () => {
    expect(parseTescoPage(noMatch, '75461', DURING)).toBeNull();
    // the page does list 76461 and a non-LEGO "Trixie 2461"
    expect(parseTescoPage(noMatch, '76461', DURING)).toMatchObject({
      price: 11990,
      clubcardPrice: 9490,
    });
    expect(parseTescoPage(noMatch, '2461', DURING)).toBeNull();
  });

  it('wants the exact set number beside the LEGO name', () => {
    expect(parseTescoPage(pageWith('LEGO City 754610 Busz'), '75461')).toBeNull();
    expect(parseTescoPage(pageWith('LEGO City 7546 Busz'), '75461')).toBeNull();
    expect(parseTescoPage(pageWith('Lego Ninjago magazin'), '75461')).toBeNull();
    expect(parseTescoPage(pageWith('LEGO® City 75461 Busz'), '75461')).toMatchObject({
      price: 9990,
    });
  });

  it('skips a product that is not for sale', () => {
    expect(parseTescoPage(pageWith('LEGO City 75461', { isForSale: false }), '75461')).toBeNull();
  });

  it('reads the Clubcard amount from the text when the page has no number for it', () => {
    const promo = (description: string) =>
      pageWith('LEGO City 75461', {
        promotions: [{ attributes: ['CLUBCARD_PRICING'], description }],
      });
    expect(parseTescoPage(promo('7 490 Ft 25% kedvezmény Clubcarddal'), '75461')).toMatchObject({
      clubcardPrice: 7490,
    });
    // a multi-buy offer does not start with a price; a "Clubcard price" above the regular one is ignored
    expect(parseTescoPage(promo('2 db esetén 9000 Ft Clubcarddal'), '75461')).not.toHaveProperty(
      'clubcardPrice'
    );
    expect(parseTescoPage(promo('12990 Ft Clubcarddal'), '75461')).not.toHaveProperty(
      'clubcardPrice'
    );
  });

  it("prefers the page's own number for the Clubcard price to its text", () => {
    const page = pageWith('LEGO City 75461', {
      promotions: [
        {
          attributes: ['CLUBCARD_PRICING'],
          description: '7990 Ft Clubcarddal',
          metaData: { seo: { afterDiscountPrice: 7490 } },
        },
      ],
    });
    expect(parseTescoPage(page, '75461')).toMatchObject({ clubcardPrice: 7490 });
  });

  it('leaves other promotions alone', () => {
    const page = pageWith('LEGO City 75461', {
      promotions: [{ attributes: ['PRICE_CUT'], description: '5000 Ft' }],
    });
    expect(parseTescoPage(page, '75461')).not.toHaveProperty('clubcardPrice');
  });

  it('calls a page without product data a refusal, naming its title', () => {
    expect(readProductCache(refused)).toBeNull();
    expect(() => parseTescoPage(refused, '10370')).toThrow(TescoRefused);
    expect(() => parseTescoPage(refused, '10370')).toThrow(
      'tesco.hu sent no product data ("Hiba")'
    );
  });
});

describe('createTesco', () => {
  it('reads one search page per set, through the reader it is given', async () => {
    const asked: string[] = [];
    const tesco = createTesco({
      read: async (url) => {
        asked.push(url);
        return search10370;
      },
      now: () => DURING,
    });
    expect(await tesco.lookup('10370-1')).toMatchObject({ price: 19990, clubcardPrice: 13990 });
    expect(asked).toEqual(['https://bevasarlas.tesco.hu/shop/hu-HU/search?query=10370']);
  });

  it('asks nothing for a value that is not a set number', async () => {
    const tesco = createTesco({
      read: async () => {
        throw new Error('should not read');
      },
    });
    expect(await tesco.lookup('../admin')).toBeNull();
  });

  it('fails when the page could not be read, or was refused', async () => {
    await expect(createTesco({ read: async () => null }).lookup('10370')).rejects.toThrow(
      TescoRefused
    );
    await expect(createTesco({ read: async () => refused }).lookup('10370')).rejects.toThrow(
      TescoRefused
    );
  });
});
