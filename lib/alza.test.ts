import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ALZA_LISTING_URL,
  AlzaRefused,
  createAlza,
  parseForints,
  parseListingPage,
  pickAlzaCard,
  type AlzaCard,
} from './alza';

// Cards saved from https://www.alza.hu/jatekok/lego/18851136.htm as the installed browser read it
// (2026-12-07), trimmed to the product cards; refused.html is written by hand (see its header).
const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/alza/${name}`, import.meta.url)), 'utf8');
const page1 = fixture('listing-page-1.html');
const page2 = fixture('listing-page-2.html');
const last = fixture('listing-last.html');
const refused = fixture('refused.html');

const PAGE2_URL = 'https://www.alza.hu/jatekok/lego/18851136-p2.htm';
const PAGE3_URL = 'https://www.alza.hu/jatekok/lego/18851136-p3.htm';
const URL_11373 =
  'https://www.alza.hu/jatekok/lego-icons-11373-a-gyuruk-ura-sauron-sisakja-d13234257.htm';
const URL_76449_NEW =
  'https://www.alza.hu/jatekok/lego-harry-potter-76449-szornyek-szornyu-konyve-d12914475.htm';
const URL_42143 = 'https://www.alza.hu/jatekok/lego-technic-42143-ferrari-daytona-sp3-d7304039.htm';

const cardsOf = (...pages: string[]): AlzaCard[] => pages.flatMap((p) => parseListingPage(p).cards);

/** A card built by hand, for the matching rules. */
const card = (extra: Partial<AlzaCard> = {}): AlzaCard => ({
  code: 'LO75461',
  name: 'LEGO® City 75461 Busz',
  url: 'https://www.alza.hu/lego-city-75461-d1.htm',
  price: 9990,
  inStock: true,
  ...extra,
});

describe('parseForints', () => {
  it('reads forints written with spaces or non-breaking spaces', () => {
    expect(parseForints('19 030 Ft')).toBe(19030);
    expect(parseForints('125 850 Ft')).toBe(125850);
    expect(parseForints('9990 Ft')).toBe(9990);
    expect(parseForints('<b>1&nbsp;290</b>&nbsp;Ft')).toBe(1290);
  });

  it('gives null for text with no forint amount', () => {
    expect(parseForints(null)).toBeNull();
    expect(parseForints('')).toBeNull();
    expect(parseForints('Raktáron')).toBeNull();
    expect(parseForints('0 Ft')).toBeNull();
  });
});

describe('parseListingPage', () => {
  it('reads a sale card and a new card: current price, price before, stock, product page', () => {
    const { cards, next } = parseListingPage(page1);
    expect(cards).toEqual([
      {
        code: 'LO11373',
        name: 'LEGO® Icons 11373 A Gyűrűk Ura: Sauron sisakja',
        url: URL_11373,
        price: 19030,
        listPrice: 22390,
        inStock: true,
      },
      {
        code: 'LO76449',
        name: 'LEGO® Harry Potter™ 76449 Szörnyek szörnyű könyve',
        url: URL_76449_NEW,
        price: 18690,
        inStock: true,
      },
    ]);
    expect(next).toBe(PAGE2_URL);
  });

  it('marks an opened box, an unavailable set and a pre-order as not in stock', () => {
    const { cards, next } = parseListingPage(page2);
    const byCode = (code: string, price?: number) =>
      cards.find((c) => c.code === code && (price === undefined || c.price === price));
    expect(byCode('LO42143')).toMatchObject({
      price: 125850,
      listPrice: 139990,
      inStock: true,
      url: URL_42143,
    });
    // "Felbontott - raktáron 1 db": the same code as the new set, a cheaper opened box
    expect(byCode('LO76449')).toMatchObject({ price: 17790, inStock: false });
    expect(byCode('LO42154')).toMatchObject({ inStock: false });
    // "Várható időpont: ...": a pre-order price is not a price to buy it at
    expect(byCode('LO34104')).toMatchObject({ inStock: false });
    expect(cards).toHaveLength(4);
    expect(next).toBe(PAGE3_URL);
  });

  it('keeps no price before a discount that is not higher than the price', () => {
    const html = page1.replace('22&nbsp;390&nbsp;Ft', '19&nbsp;030&nbsp;Ft');
    expect(parseListingPage(html).cards[0]).not.toHaveProperty('listPrice');
  });

  it('finds no next page on the last page, and not in a slider button', () => {
    const { cards, next } = parseListingPage(last);
    expect(cards).toEqual([]);
    expect(next).toBeNull();
  });

  it('follows the pager only on the LEGO category of the shop', () => {
    const withNext = (href: string) =>
      page1.replace(/(class="next fa fa-chevron-right" href=")[^"]*"/, `$1${href}"`);
    expect(parseListingPage(withNext('18851136-p2.htm')).next).toBe(PAGE2_URL);
    expect(parseListingPage(withNext('https://evil.example/x.htm')).next).toBeNull();
    expect(parseListingPage(withNext('/akcio/18851136-p2.htm')).next).toBeNull();
  });

  it('skips a card with no price or no product link', () => {
    const noPrice = page1.replace(
      /<span class="ads-pb__price-value js-price-box__primary-price__value">19&nbsp;030&nbsp;Ft<\/span>/,
      ''
    );
    expect(parseListingPage(noPrice).cards.map((c) => c.code)).toEqual(['LO76449']);
  });

  it('calls a page that is not a listing a refusal', () => {
    expect(() => parseListingPage(refused)).toThrow(AlzaRefused);
    expect(() => parseListingPage('')).toThrow(AlzaRefused);
  });
});

describe('pickAlzaCard', () => {
  it('prices a sale card and links its product page', () => {
    expect(pickAlzaCard(cardsOf(page1, page2), '11373')).toEqual({
      url: URL_11373,
      price: 19030,
      currency: 'HUF',
      listPrice: 22390,
    });
    expect(pickAlzaCard(cardsOf(page1, page2), '42143-1')).toEqual({
      url: URL_42143,
      price: 125850,
      currency: 'HUF',
      listPrice: 139990,
    });
  });

  it('takes the new set, never the cheaper opened box with the same code', () => {
    expect(pickAlzaCard(cardsOf(page1, page2), '76449')).toEqual({
      url: URL_76449_NEW,
      price: 18690,
      currency: 'HUF',
    });
    // with only the page that lists the opened box, the set is not for sale
    expect(pickAlzaCard(cardsOf(page2), '76449')).toBeNull();
  });

  it('gives no price for a set that is out of stock or only a pre-order', () => {
    expect(pickAlzaCard(cardsOf(page2), '42154')).toBeNull();
    expect(pickAlzaCard(cardsOf(page2), '34104')).toBeNull();
  });

  it('gives no price for a set the shop does not list', () => {
    expect(pickAlzaCard(cardsOf(page1, page2), '10497')).toBeNull();
    expect(pickAlzaCard(cardsOf(page1, page2), '75313')).toBeNull();
    expect(pickAlzaCard([], '42143')).toBeNull();
  });

  it('does not take a set whose number only contains or is contained in the one asked', () => {
    const cards = cardsOf(page1, page2);
    // LO76449 is on the page: a near number must not match it
    expect(pickAlzaCard(cards, '7644')).toBeNull();
    expect(pickAlzaCard(cards, '6449')).toBeNull();
    expect(pickAlzaCard(cards, '764490')).toBeNull();
    expect(pickAlzaCard(cards, '1137')).toBeNull();
  });

  it('takes the cheapest of several cards in stock for the same set', () => {
    const cards = [
      card({ price: 11990, url: 'https://www.alza.hu/a-d1.htm' }),
      card({ price: 9990, url: 'https://www.alza.hu/b-d2.htm' }),
      card({ price: 8990, url: 'https://www.alza.hu/c-d3.htm', inStock: false }),
    ];
    expect(pickAlzaCard(cards, '75461')).toEqual({
      url: 'https://www.alza.hu/b-d2.htm',
      price: 9990,
      currency: 'HUF',
    });
  });

  it('wants a LEGO card', () => {
    expect(pickAlzaCard([card({ code: '99', name: 'Busz 75461 modell' })], '75461')).toBeNull();
    expect(pickAlzaCard([card({ code: 'XY75461', name: 'Busz 75461' })], '75461')).toBeNull();
  });

  it('reads the set number from the name only for a card with no LO code', () => {
    expect(
      pickAlzaCard([card({ code: 'X1', name: 'LEGO® City 75461 Busz' })], '75461')
    ).toMatchObject({ price: 9990 });
    expect(
      pickAlzaCard([card({ code: 'X1', name: 'LEGO® City 754610 Busz' })], '75461')
    ).toBeNull();
    expect(pickAlzaCard([card({ code: 'X1', name: 'LEGO® City 7546 Busz' })], '75461')).toBeNull();
    // a card with an LO code is told by the code alone, whatever its name says
    expect(pickAlzaCard([card({ code: 'LO11111', name: 'LEGO® City 75461' })], '75461')).toBeNull();
  });

  it('asks nothing of a value that is not a set number', () => {
    expect(pickAlzaCard(cardsOf(page1), '../admin')).toBeNull();
    expect(pickAlzaCard(cardsOf(page1), '')).toBeNull();
  });
});

/** A fake read of the listing: page 1, page 2 and the last page, in the order the pager leads. */
const pagesByUrl = (): Record<string, string> => ({
  [ALZA_LISTING_URL]: page1,
  [PAGE2_URL]: page2,
  [PAGE3_URL]: last,
});

describe('createAlza', () => {
  it('follows the pager from the first page, pausing between pages', async () => {
    const asked: string[] = [];
    const pages = pagesByUrl();
    const slept: number[] = [];
    const alza = createAlza({
      read: async (url) => {
        asked.push(url);
        return pages[url] ?? null;
      },
      sleep: async (ms) => {
        slept.push(ms);
      },
      now: () => 0,
    });
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850, url: URL_42143 });
    expect(asked).toEqual([ALZA_LISTING_URL, PAGE2_URL, PAGE3_URL]);
    // a pause before each page after the first, none before the first
    expect(slept).toEqual([1500, 1500]);
  });

  it('answers every set of a batch from one read, and again within the time the index is kept', async () => {
    let reads = 0;
    const pages = pagesByUrl();
    let at = 1_000;
    const alza = createAlza({
      read: async (url) => {
        reads += 1;
        return pages[url] ?? null;
      },
      sleep: async () => {},
      now: () => at,
      ttlMs: 60_000,
    });
    expect(await alza.lookup('11373')).toMatchObject({ price: 19030 });
    expect(await alza.lookup('76449')).toMatchObject({ price: 18690 });
    expect(await alza.lookup('10497')).toBeNull();
    expect(reads).toBe(3);
    at += 59_000;
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850 });
    expect(reads).toBe(3);
    // after the time, it reads the listing again
    at += 2_000;
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850 });
    expect(reads).toBe(6);
  });

  it('reads the listing once for lookups made at the same time', async () => {
    let reads = 0;
    const pages = pagesByUrl();
    const alza = createAlza({
      read: async (url) => {
        reads += 1;
        return pages[url] ?? null;
      },
      sleep: async () => {},
      now: () => 0,
    });
    const found = await Promise.all([
      alza.lookup('11373'),
      alza.lookup('42143'),
      alza.lookup('10497'),
    ]);
    expect(found.map((f) => f?.price ?? null)).toEqual([19030, 125850, null]);
    expect(reads).toBe(3);
  });

  it('asks nothing for a value that is not a set number', async () => {
    const alza = createAlza({
      read: async () => {
        throw new Error('should not read');
      },
    });
    expect(await alza.lookup('../admin')).toBeNull();
  });

  it('keeps a refusal for a while: nothing is asked again, then it tries again', async () => {
    let reads = 0;
    let at = 0;
    let answer: string | null = refused;
    const pages = pagesByUrl();
    const alza = createAlza({
      read: async (url) => {
        reads += 1;
        return answer ?? pages[url] ?? null;
      },
      sleep: async () => {},
      now: () => at,
    });
    await expect(alza.lookup('42143')).rejects.toThrow(AlzaRefused);
    expect(reads).toBe(1);
    at += 14 * 60 * 1000;
    await expect(alza.lookup('11373')).rejects.toThrow(AlzaRefused);
    expect(reads).toBe(1);
    at += 2 * 60 * 1000;
    answer = null;
    expect(await alza.lookup('11373')).toMatchObject({ price: 19030 });
    expect(reads).toBe(4);
  });

  it('fails when a page could not be read, and never answers from a partial index', async () => {
    const pages = pagesByUrl();
    const alza = createAlza({
      read: async (url) => (url === PAGE2_URL ? null : (pages[url] ?? null)),
      sleep: async () => {},
      now: () => 0,
    });
    // LO11373 is on the first page, which was read, yet the whole read fails
    await expect(alza.lookup('11373')).rejects.toThrow('alza.hu could not be read');
  });

  it('fails when the listing holds no products at all', async () => {
    const alza = createAlza({ read: async () => last, sleep: async () => {} });
    await expect(alza.lookup('42143')).rejects.toThrow('alza.hu listed no products');
  });

  it('stops at a pager that leads back to a page already read', async () => {
    let reads = 0;
    const alza = createAlza({
      read: async () => {
        reads += 1;
        // the page's next link leads back to the first page
        return page1.replace(
          /(class="next fa fa-chevron-right" href=")[^"]*"/,
          (_, head: string) => `${head}18851136.htm"`
        );
      },
      sleep: async () => {},
      now: () => 0,
    });
    expect(await alza.lookup('11373')).toMatchObject({ price: 19030 });
    expect(reads).toBe(1);
  });
});
