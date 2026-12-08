import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ALZA_LISTING_URL,
  ALZA_MEMORY_CAP,
  AlzaRefused,
  alzaProductUrl,
  createAlza,
  createAlzaMemory,
  parseForints,
  parseListingPage,
  parseProductPage,
  pickAlzaCard,
  priceFromProductPage,
  type AlzaCard,
  type AlzaMemory,
} from './alza';

// Cards saved from https://www.alza.hu/jatekok/lego/18851136.htm as the installed browser read it
// (2026-12-07), trimmed to the product cards; refused.html is written by hand (see its header).
// The product-*.html pages were saved the same day from the product pages the cards link to
// (product-gone.html is synthetic, see its header).
const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/alza/${name}`, import.meta.url)), 'utf8');
const page1 = fixture('listing-page-1.html');
const page2 = fixture('listing-page-2.html');
const last = fixture('listing-last.html');
const refused = fixture('refused.html');
const product = {
  sale42143: fixture('product-sale-42143.html'),
  sale11373: fixture('product-sale-11373.html'),
  new76449: fixture('product-new-76449.html'),
  openbox76449: fixture('product-openbox-76449.html'),
  soldout42154: fixture('product-soldout-42154.html'),
  preorder34104: fixture('product-preorder-34104.html'),
  gone: fixture('product-gone.html'),
};

const PAGE2_URL = 'https://www.alza.hu/jatekok/lego/18851136-p2.htm';
const PAGE3_URL = 'https://www.alza.hu/jatekok/lego/18851136-p3.htm';
const URL_11373 =
  'https://www.alza.hu/jatekok/lego-icons-11373-a-gyuruk-ura-sauron-sisakja-d13234257.htm';
const URL_76449_NEW =
  'https://www.alza.hu/jatekok/lego-harry-potter-76449-szornyek-szornyu-konyve-d12914475.htm';
const URL_42143 = 'https://www.alza.hu/jatekok/lego-technic-42143-ferrari-daytona-sp3-d7304039.htm';
const URL_76449_OPEN =
  'https://www.alza.hu/jatekok/lego-harry-potter-76449-hryzajici-kniha-obludne-obludarium-levne-d12993166.htm';
const URL_42154 = 'https://www.alza.hu/jatekok/lego-technic-42154-2022-ford-gt-d7632460.htm';
const URL_34104 =
  'https://www.alza.hu/jatekok/lego-cutelings-34104-swiftii-a-kalandvagyo-kiskutya-d13684871.htm';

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

describe('parseProductPage', () => {
  it('reads a sale page: the Product block, the price box and the stock line', () => {
    expect(parseProductPage(product.sale42143)).toEqual({
      sku: 'LO42143',
      name: 'LEGO® Technic 42143 Ferrari Daytona SP3',
      condition: 'NewCondition',
      availability: 'InStock',
      jsonPrice: 125851.01,
      jsonCurrency: 'HUF',
      price: 125850,
      listPrice: 139990,
      stock: 'Raktáron',
    });
  });

  it('reads a page at its regular price: no price before, a stock line with a count', () => {
    expect(parseProductPage(product.new76449)).toMatchObject({
      sku: 'LO76449',
      price: 18690,
      jsonPrice: 18690,
      listPrice: null,
      stock: 'Raktáron > 5 db',
    });
  });

  it('reads the opened box of a set as another product: its own sku, used, Felbontott', () => {
    expect(parseProductPage(product.openbox76449)).toMatchObject({
      sku: 'LO76449_openbox',
      condition: 'UsedCondition',
      availability: 'Discontinued',
      price: 17790,
      stock: 'Felbontott',
    });
  });

  it('reads a sold out and a pre-order page as they say', () => {
    expect(parseProductPage(product.soldout42154)).toMatchObject({
      sku: 'LO42154',
      availability: 'Discontinued',
      stock: 'Pillanatnyilag nem elérhető',
    });
    expect(parseProductPage(product.preorder34104)).toMatchObject({
      sku: 'LO34104',
      availability: 'PreOrder',
      stock: expect.stringMatching(/^Várható időpont/),
    });
  });

  it('reads a page of the shop with no product as empty, not as a refusal', () => {
    expect(parseProductPage(product.gone)).toEqual({
      sku: null,
      name: null,
      condition: null,
      availability: null,
      jsonPrice: null,
      jsonCurrency: null,
      price: null,
      listPrice: null,
      stock: null,
    });
  });

  it('calls a page that is not the shop its own a refusal', () => {
    expect(() => parseProductPage(refused)).toThrow(AlzaRefused);
    expect(() => parseProductPage('')).toThrow(AlzaRefused);
    expect(() => parseProductPage('<html><body>www.alza.hu</body></html>')).toThrow(AlzaRefused);
  });

  it('skips a script block that is not JSON', () => {
    const broken = product.sale42143.replace(
      '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product"',
      '<script type="application/ld+json">{ not json </script><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product"'
    );
    expect(parseProductPage(broken)).toMatchObject({ sku: 'LO42143', price: 125850 });
  });
});

describe('priceFromProductPage', () => {
  const priceOf = (html: string, set: string, url = URL_42143) =>
    priceFromProductPage(parseProductPage(html), set, url);

  it('prices a set in stock: the price box, the price before when it is higher', () => {
    expect(priceOf(product.sale42143, '42143')).toEqual({
      url: URL_42143,
      price: 125850,
      currency: 'HUF',
      listPrice: 139990,
    });
    expect(priceOf(product.new76449, '76449-1', URL_76449_NEW)).toEqual({
      url: URL_76449_NEW,
      price: 18690,
      currency: 'HUF',
    });
    expect(priceOf(product.sale11373, '11373', URL_11373)).toMatchObject({
      price: 19030,
      listPrice: 22390,
    });
  });

  it('gives nothing for the page of another set, whole or partial number', () => {
    expect(priceOf(product.sale11373, '42143')).toBeNull();
    expect(priceOf(product.sale42143, '4214')).toBeNull();
    expect(priceOf(product.sale42143, '421430')).toBeNull();
    expect(priceOf(product.sale42143, '../admin')).toBeNull();
  });

  it('never counts an opened box, a sold out set, a pre-order or a removed product', () => {
    // the opened box has the number of the new set in its sku, but is not it
    expect(priceOf(product.openbox76449, '76449', URL_76449_OPEN)).toBeNull();
    expect(priceOf(product.soldout42154, '42154', URL_42154)).toBeNull();
    expect(priceOf(product.preorder34104, '34104', URL_34104)).toBeNull();
    expect(priceOf(product.gone, '42143')).toBeNull();
  });

  it('gives nothing when the page says the set cannot be bought, whatever the stock line says', () => {
    const notBuyable = product.sale42143.replace('schema.org/InStock', 'schema.org/OutOfStock');
    expect(priceOf(notBuyable, '42143')).toBeNull();
    const used = product.sale42143.replace('schema.org/NewCondition', 'schema.org/UsedCondition');
    expect(priceOf(used, '42143')).toBeNull();
    const noStockLine = product.sale42143.replace(/stcStock/g, 'stcOther');
    expect(priceOf(noStockLine, '42143')).toBeNull();
  });

  it('gives nothing when the price is not in forints or the two prices disagree', () => {
    const euro = product.sale42143.replace(/"priceCurrency":"HUF"/g, '"priceCurrency":"EUR"');
    expect(priceOf(euro, '42143')).toBeNull();
    const disagree = product.sale42143.replace(
      'primary-price__value">125&nbsp;850&nbsp;Ft',
      'primary-price__value">99&nbsp;850&nbsp;Ft'
    );
    expect(priceOf(disagree, '42143')).toBeNull();
    const noBox = product.sale42143.replace(/data-testid="price-primary"/, 'data-testid="other"');
    expect(priceOf(noBox, '42143')).toBeNull();
  });

  it('names the set by a LEGO name when the page has no LO sku', () => {
    const noSku = product.sale42143.replace('"sku":"LO42143",', '');
    expect(priceOf(noSku, '42143')).toMatchObject({ price: 125850 });
    expect(priceOf(noSku, '4214')).toBeNull();
    const notLego = noSku.replace('"name":"LEGO® Technic 42143', '"name":"Model 42143');
    expect(priceOf(notLego, '42143')).toBeNull();
  });

  it('keeps no price before a discount that is not higher than the price', () => {
    const same = product.sale42143.replace(/(js-compare-price">)139&nbsp;990/, '$1125&nbsp;850');
    expect(priceOf(same, '42143')).not.toHaveProperty('listPrice');
  });
});

describe('alzaProductUrl', () => {
  it('keeps a product page of the shop, without query or fragment, and nothing else', () => {
    expect(alzaProductUrl(`${URL_42143}?x=1#top`)).toBe(URL_42143);
    expect(alzaProductUrl('/jatekok/lego-technic-d1.htm')).toBe(
      'https://www.alza.hu/jatekok/lego-technic-d1.htm'
    );
    expect(alzaProductUrl('https://evil.example/x.htm')).toBeNull();
    expect(alzaProductUrl('https://www.alza.hu/jatekok/lego/')).toBeNull();
    expect(alzaProductUrl(null)).toBeNull();
    expect(alzaProductUrl('')).toBeNull();
  });
});

describe('createAlzaMemory', () => {
  it('keeps a product page per set and forgets it', () => {
    const memory = createAlzaMemory();
    expect(memory.get('42143')).toBeNull();
    memory.remember('42143', URL_42143);
    expect(memory.get('42143')).toBe(URL_42143);
    memory.forget('42143');
    expect(memory.get('42143')).toBeNull();
  });

  it('drops the oldest set beyond its cap', () => {
    const memory = createAlzaMemory();
    for (let i = 0; i <= ALZA_MEMORY_CAP; i += 1)
      memory.remember(String(100000 + i), `https://www.alza.hu/p${i}-d${i}.htm`);
    expect(memory.get('100000')).toBeNull();
    expect(memory.get('100001')).not.toBeNull();
    expect(memory.get(String(100000 + ALZA_MEMORY_CAP))).not.toBeNull();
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
    // the listing and the product pages, since a set found is remembered by its page
    const pages = shopPages();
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
    // after the time, a set found before is read from its own page alone (see the memory specs)
    at += 2_000;
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850 });
    expect(reads).toBe(4);
    // and a set that was not found is looked for in the listing again
    expect(await alza.lookup('10497')).toBeNull();
    expect(reads).toBe(7);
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

/** Every page the fake shop serves: the listing, and each product page by its address. */
const shopPages = (): Record<string, string> => ({
  ...pagesByUrl(),
  [URL_42143]: product.sale42143,
  [URL_11373]: product.sale11373,
  [URL_76449_NEW]: product.new76449,
  [URL_76449_OPEN]: product.openbox76449,
  [URL_42154]: product.soldout42154,
  [URL_34104]: product.preorder34104,
});

const LISTING_URLS = [ALZA_LISTING_URL, PAGE2_URL, PAGE3_URL];

/** An alza reader over the fake shop, with the pages it asked for and a clock the spec moves. */
function shop(
  options: { pages?: Record<string, string | null>; memory?: AlzaMemory; ttlMs?: number } = {}
) {
  const asked: string[] = [];
  const slept: number[] = [];
  const clock = { at: 1_000 };
  const pages = options.pages ?? shopPages();
  const memory = options.memory ?? createAlzaMemory();
  const alza = createAlza({
    read: async (url) => {
      asked.push(url);
      return pages[url] ?? null;
    },
    sleep: async (ms) => {
      slept.push(ms);
    },
    now: () => clock.at,
    ttlMs: options.ttlMs ?? 60_000,
    memory,
  });
  return { alza, asked, slept, clock, memory, pages };
}

describe('createAlza: the product page remembered per set', () => {
  it('remembers a set found in the listing and, once the index has lapsed, reads only its page', async () => {
    const { alza, asked, clock, memory } = shop();
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850, url: URL_42143 });
    expect(asked).toEqual(LISTING_URLS);
    expect(memory.get('42143')).toBe(URL_42143);

    clock.at += 61_000;
    asked.length = 0;
    expect(await alza.lookup('42143')).toEqual({
      url: URL_42143,
      price: 125850,
      currency: 'HUF',
      listPrice: 139990,
    });
    // one page, not the 39 of the listing
    expect(asked).toEqual([URL_42143]);
  });

  it('remembers every set a read listing answers, so each goes to its own page later', async () => {
    const { alza, asked, clock, memory } = shop();
    expect(await alza.lookup('11373')).toMatchObject({ price: 19030 });
    expect(await alza.lookup('76449')).toMatchObject({ price: 18690 });
    // not carried: nothing to remember
    expect(await alza.lookup('10497')).toBeNull();
    expect(memory.get('10497')).toBeNull();

    clock.at += 61_000;
    asked.length = 0;
    expect(await alza.lookup('11373')).toMatchObject({ price: 19030, url: URL_11373 });
    expect(await alza.lookup('76449')).toMatchObject({ price: 18690, url: URL_76449_NEW });
    expect(asked).toEqual([URL_11373, URL_76449_NEW]);
  });

  it('reads a set that was never remembered through the listing, and remembers it then', async () => {
    const { alza, asked, clock, memory } = shop();
    memory.remember('11373', URL_11373);
    expect(await alza.lookup('11373')).toMatchObject({ price: 19030 });
    expect(asked).toEqual([URL_11373]);
    asked.length = 0;
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850 });
    expect(asked).toEqual(LISTING_URLS);
    expect(memory.get('42143')).toBe(URL_42143);
    // the index is fresh now: answered from it, no read at all
    asked.length = 0;
    expect(await alza.lookup('11373')).toMatchObject({ price: 19030 });
    expect(asked).toEqual([]);
    clock.at += 61_000;
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850 });
    expect(asked).toEqual([URL_42143]);
  });

  it('answers from a fresh index before any remembered page', async () => {
    const { alza, asked, memory } = shop();
    expect(await alza.lookup('11373')).toMatchObject({ price: 19030 });
    asked.length = 0;
    expect(await alza.lookup('11373')).toMatchObject({ price: 19030 });
    expect(memory.get('11373')).toBe(URL_11373);
    expect(asked).toEqual([]);
  });

  it('paces product pages like listing pages: one at a time, 1.5 s apart', async () => {
    const memory = createAlzaMemory();
    memory.remember('42143', URL_42143);
    memory.remember('11373', URL_11373);
    const { alza, asked, slept } = shop({ memory });
    const found = await Promise.all([alza.lookup('42143'), alza.lookup('11373')]);
    expect(found.map((f) => f?.price)).toEqual([125850, 19030]);
    expect(asked).toEqual([URL_42143, URL_11373]);
    // no pause before the first read, one before the second
    expect(slept).toEqual([1500]);
  });

  it('drops a remembered page that shows another set and finds the set in the listing', async () => {
    const memory = createAlzaMemory();
    // the shop gave this address to another product
    memory.remember('42143', URL_11373);
    const { alza, asked } = shop({ memory });
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850, url: URL_42143 });
    expect(asked).toEqual([URL_11373, ...LISTING_URLS]);
    // the set is remembered again at the page the listing named
    expect(memory.get('42143')).toBe(URL_42143);
  });

  it('drops a remembered page that shows another set, and the set the listing lacks stays unpriced', async () => {
    const memory = createAlzaMemory();
    memory.remember('10497', URL_11373);
    const { alza, asked } = shop({ memory });
    expect(await alza.lookup('10497')).toBeNull();
    expect(asked).toEqual([URL_11373, ...LISTING_URLS]);
    expect(memory.get('10497')).toBeNull();
  });

  it.each([
    ['an opened box (Felbontott)', '76449', URL_76449_OPEN],
    ['a sold out set', '42154', URL_42154],
    ['a pre-order set', '34104', URL_34104],
  ])('gives no price from %s and drops the remembered page', async (_name, set, url) => {
    const memory = createAlzaMemory();
    memory.remember(set, url);
    const { alza, asked } = shop({ memory });
    const found = await alza.lookup(set);
    // the first read is the remembered page; the listing then answers (the new 76449 is on it)
    expect(asked).toEqual([url, ...LISTING_URLS]);
    if (set === '76449') {
      expect(found).toMatchObject({ price: 18690, url: URL_76449_NEW });
      expect(memory.get(set)).toBe(URL_76449_NEW);
    } else {
      expect(found).toBeNull();
      expect(memory.get(set)).toBeNull();
    }
  });

  it('never prices an opened box: with only the opened box listed, the set is not for sale', async () => {
    const memory = createAlzaMemory();
    memory.remember('76449', URL_76449_OPEN);
    // a listing whose only card for the set is the opened box
    const pages = { ...shopPages(), [ALZA_LISTING_URL]: page2 };
    const { alza, asked } = shop({ memory, pages });
    expect(await alza.lookup('76449')).toBeNull();
    expect(asked[0]).toBe(URL_76449_OPEN);
    expect(memory.get('76449')).toBeNull();
  });

  it('drops a remembered page that has no product on it and falls back to the listing', async () => {
    const memory = createAlzaMemory();
    memory.remember('42143', URL_42143);
    const pages = { ...shopPages(), [URL_42143]: product.gone };
    const { alza, asked } = shop({ memory, pages });
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850 });
    expect(asked).toEqual([URL_42143, ...LISTING_URLS]);
  });

  it('keeps the remembered page when the read is refused, and asks nothing again for 15 minutes', async () => {
    const memory = createAlzaMemory();
    memory.remember('42143', URL_42143);
    const pages: Record<string, string | null> = { ...shopPages(), [URL_42143]: refused };
    const { alza, asked, clock } = shop({ memory, pages });
    await expect(alza.lookup('42143')).rejects.toThrow(AlzaRefused);
    expect(asked).toEqual([URL_42143]);
    // a refusal says nothing about the set: the page stays remembered, no price is made up
    expect(memory.get('42143')).toBe(URL_42143);
    clock.at += 14 * 60 * 1000;
    await expect(alza.lookup('42143')).rejects.toThrow(AlzaRefused);
    await expect(alza.lookup('11373')).rejects.toThrow(AlzaRefused);
    expect(asked).toEqual([URL_42143]);
    // after the wait it reads the page again
    clock.at += 2 * 60 * 1000;
    pages[URL_42143] = product.sale42143;
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850 });
    expect(asked).toEqual([URL_42143, URL_42143]);
  });

  it('fails, keeping the remembered page, when the product page cannot be read', async () => {
    const memory = createAlzaMemory();
    memory.remember('42143', URL_42143);
    const { alza, asked } = shop({ memory, pages: {} });
    await expect(alza.lookup('42143')).rejects.toThrow('alza.hu could not be read');
    expect(asked).toEqual([URL_42143]);
    expect(memory.get('42143')).toBe(URL_42143);
  });

  it('reads no address that is not a product page of the shop, and drops it', async () => {
    const forgotten: string[] = [];
    const evil: AlzaMemory = {
      get: () => 'https://evil.example/x.htm',
      remember: () => {},
      forget: (set) => {
        forgotten.push(set);
      },
    };
    const { alza, asked } = shop({ memory: evil });
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850 });
    expect(asked).toEqual(LISTING_URLS);
    expect(forgotten).toEqual(['42143']);
  });

  it('goes on when the memory fails: the lookup still reads the listing', async () => {
    const broken: AlzaMemory = {
      get: () => {
        throw new Error('disk gone');
      },
      remember: () => {
        throw new Error('disk gone');
      },
      forget: () => {
        throw new Error('disk gone');
      },
    };
    const { alza, asked, clock } = shop({ memory: broken });
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850 });
    clock.at += 61_000;
    asked.length = 0;
    expect(await alza.lookup('42143')).toMatchObject({ price: 125850 });
    expect(asked).toEqual(LISTING_URLS);
  });

  it('remembers nothing for a set the shop does not list, and nothing from a failed read', async () => {
    const { alza, memory } = shop({ pages: { [ALZA_LISTING_URL]: refused } });
    await expect(alza.lookup('42143')).rejects.toThrow(AlzaRefused);
    expect(memory.get('42143')).toBeNull();
  });
});
