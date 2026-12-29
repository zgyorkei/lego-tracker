// The lt-lookup routes over a fake scraper: the shared routes read the pages it
// returns, only the lookup and teaching routes are reachable, and nothing here
// opens a browser, the network or Gemini (the service's key is a test value,
// and the process's own GEMINI_API_KEY is emptied while teaching is tried).

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PriceScraper } from '../lib/server-api.js';
import { GEMINI_KEY_NOTE, geminiKeySet, isLookupRoute, lookupRoutes } from './lookupService';

// The plain requests of the shared routes go through axios, replaced here by a few saved
// Brickset answers (for the theme), so nothing in this spec reaches the network: 31393 is a
// page with a theme, 88888 a page that names none, 99999 Brickset's own 404 (no such set) and
// 77777 a 503 (the read cannot be made, LT.THEME-AUTO.FIX2).
const axiosGets = vi.hoisted(() => [] as string[]);
vi.mock('axios', () => ({
  default: {
    get: async (url: string) => {
      axiosGets.push(url);
      if (url.startsWith('https://brickset.com/sets/31393-1')) {
        return {
          data: '<h1>31393 Grey Wolf</h1><dl><dt>Theme group</dt><dd>Modern day</dd><dt>Theme</dt><dd><a>Creator</a></dd><dt>Subtheme</dt><dd><a>3 in 1</a></dd></dl>',
        };
      }
      if (url.startsWith('https://brickset.com/sets/88888-1')) {
        return { data: '<h1>88888 Plain Box</h1><dl><dt>Pieces</dt><dd>12</dd></dl>' };
      }
      const refused = (status: number) =>
        Object.assign(new Error(`status ${status}`), { response: { status, headers: {} } });
      if (url.startsWith('https://brickset.com/sets/99999-1')) throw refused(404);
      if (url.startsWith('https://brickset.com/sets/77777-1')) throw refused(503);
      throw new Error(`not in this spec: ${url}`);
    },
  },
}));

const LEGO_PAGE = `<h1 data-test="product-overview-name">Grey Wolf</h1>
  <meta property="og:image" content="https://x/img.png">
  <script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","price":"16999","priceCurrency":"HUF"}}</script>`;
const TEST_KEY = 'test-only-not-a-key';

describe('which requests lt-lookup answers', () => {
  it('takes the set lookup, image, price and teaching routes', () => {
    expect(isLookupRoute('GET', '/api/lego/31393?skipImage=true')).toBe(true);
    expect(isLookupRoute('GET', '/api/minifigures/71045')).toBe(true);
    expect(isLookupRoute('POST', '/api/batch-images')).toBe(true);
    expect(isLookupRoute('POST', '/api/prices/31393')).toBe(true);
    expect(isLookupRoute('POST', '/api/prices-batch')).toBe(true);
    expect(isLookupRoute('POST', '/api/teach-source')).toBe(true);
  });

  it('leaves every other route, and the wrong method, to the host', () => {
    expect(isLookupRoute('GET', '/api/teach-source')).toBe(false);
    expect(isLookupRoute('GET', '/api/session/token')).toBe(false);
    expect(isLookupRoute('GET', '/api/planned-sets/abc')).toBe(false);
    expect(isLookupRoute('GET', '/api/last-chance')).toBe(false);
    expect(isLookupRoute('GET', '/api/exchange-rates')).toBe(false);
    expect(isLookupRoute('POST', '/api/lego/31393')).toBe(false);
    expect(isLookupRoute('GET', '/api/prices-batch')).toBe(false);
    expect(isLookupRoute('GET', '/api/lego/31393/extra')).toBe(false);
    expect(isLookupRoute(undefined, undefined)).toBe(false);
  });

  it('teaches only with a Gemini key in the environment', () => {
    expect(geminiKeySet({})).toBe(false);
    expect(geminiKeySet({ GEMINI_API_KEY: '' })).toBe(false);
    expect(geminiKeySet({ GEMINI_API_KEY: 'MY_GEMINI_API_KEY' })).toBe(false);
    expect(geminiKeySet({ GEMINI_API_KEY: TEST_KEY })).toBe(true);
  });
});

describe('the lt-lookup routes', () => {
  const pages = vi.fn(async (url: string) => (url.includes('lego.com') ? LEGO_PAGE : null));
  const capturePage = vi.fn(async (url: string) => ({
    html: '<div class="card"><h2>LEGO 31393 Grey Wolf</h2><span>12,99 EUR</span></div>',
    title: 'Search',
    finalUrl: url,
  }));
  const testRecipe = vi.fn(async () => ({
    price: null,
    url: null,
    cardsFound: 0,
    matched: 0,
    titles: [],
    blocked: false,
  }));
  const scraper: PriceScraper = {
    scrapePrice: vi.fn(async () => null),
    fetchPageHtml: pages,
    capturePage,
    testRecipe,
  };
  const passedOn = vi.fn();
  const servers: http.Server[] = [];

  /** The routes on a loopback port, with `env` as the service's environment. */
  const serve = async (env: NodeJS.ProcessEnv): Promise<string> => {
    const handle = lookupRoutes(scraper, env);
    const server = http.createServer((req, res) =>
      handle(req, res, (err) => {
        passedOn(req.url, err);
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found (host)' }));
      })
    );
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  let base: string;
  let withKey: string;
  beforeAll(async () => {
    base = await serve({});
    withKey = await serve({ GEMINI_API_KEY: TEST_KEY });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await Promise.all(servers.map((s) => new Promise<void>((r) => s.close(() => r()))));
  });

  const teach = (at: string, body: unknown) =>
    fetch(`${at}/api/teach-source`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const shop = {
    name: 'Shop',
    currency: 'EUR',
    urlTemplate: 'https://93.184.216.34/s?q={setNumber}',
  };

  it("reads a set's details from LEGO.com in the local browser, and its theme from Brickset, no AI", async () => {
    axiosGets.length = 0;
    const res = await fetch(`${base}/api/lego/31393`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      name: 'Grey Wolf',
      priceHuf: 16999,
      image: 'https://x/img.png',
      url: 'https://www.lego.com/hu-hu/product/31393',
      theme: 'Creator 3-in-1',
    });
    expect(pages.mock.calls.map((c) => c[0])).toEqual([
      'https://www.lego.com/hu-hu/product/31393',
      'https://www.lego.com/en-us/product/31393',
    ]);
    expect(axiosGets).toEqual(['https://brickset.com/sets/31393-1']);
  });

  it('reads no Brickset page for the theme of a set that has one (skipTheme)', async () => {
    axiosGets.length = 0;
    const res = await fetch(`${base}/api/lego/31393?skipTheme=true`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      name: 'Grey Wolf',
      priceHuf: 16999,
      image: 'https://x/img.png',
      url: 'https://www.lego.com/hu-hu/product/31393',
    });
    expect(axiosGets).toEqual([]);
  });

  it("answers a set's theme alone for the page's backfill (themeOnly): one LEGO.com page, then Brickset", async () => {
    axiosGets.length = 0;
    pages.mockClear();
    const res = await fetch(`${base}/api/lego/31393?themeOnly=true`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ theme: 'Creator 3-in-1' });
    expect(pages.mock.calls.map((c) => c[0])).toEqual(['https://www.lego.com/en-us/product/31393']);
    expect(axiosGets).toEqual(['https://brickset.com/sets/31393-1']);
  });

  it('answers 404 to a theme-only read when no source names a theme', async () => {
    // Brickset has no such set (its own 404), and a Brickset page that was read and names none.
    const res = await fetch(`${base}/api/lego/99999?themeOnly=true`);
    expect(res.status).toBe(404);
    expect((await res.json()).error).toMatch(/No theme was found for set 99999/);
    const plain = await fetch(`${base}/api/lego/88888?themeOnly=true`);
    expect(plain.status).toBe(404);
    expect((await plain.json()).error).toMatch(/No theme was found for set 88888/);
    const bad = await fetch(`${base}/api/lego/${encodeURIComponent('31393;x')}?themeOnly=true`);
    expect(bad.status).toBe(400);
  });

  // LT.THEME-AUTO.FIX2: a read that could not be made is not "no theme": the page's backfill maps
  // 404 to "none" (not asked again for a week) and any other failure to "error" (asked again in an
  // hour, the batch stops), so a throttled or failing Brickset must not answer 404.
  it('answers an error status, not 404, to a theme-only read that could not be made', async () => {
    const res = await fetch(`${base}/api/lego/77777?themeOnly=true`);
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toMatch(/set 77777 could not be read \(status 503\)/);
    expect(body.error).not.toMatch(/No theme was found/);
  });

  it('reads the JSON body and checks it as the website does', async () => {
    const res = await fetch(`${base}/api/batch-images`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setNumbers: [] }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('No set numbers provided');
    const bad = await fetch(`${base}/api/lego/${encodeURIComponent('31393;x')}`);
    expect(bad.status).toBe(400);
  });

  it('says whether it can teach, and never what the key is', async () => {
    const without = await fetch(`${base}/teach`);
    expect(await without.json()).toEqual({ gemini: false });
    const text = await (await fetch(`${withKey}/teach`)).text();
    expect(JSON.parse(text)).toEqual({ gemini: true });
    expect(text).not.toContain(TEST_KEY);
  });

  it('refuses to teach without a key before any browser opens', async () => {
    const res = await teach(base, { source: shop, setNumbers: ['31393'] });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: GEMINI_KEY_NOTE, geminiKeyMissing: true });
    expect(capturePage).not.toHaveBeenCalled();
  });

  it("checks a teach request as the desktop app's route does", async () => {
    const res = await teach(withKey, {
      source: { ...shop, urlTemplate: 'https://x/s' },
      setNumbers: ['31393'],
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/URL template containing \{setNumber\}/);
    const tooMany = await teach(withKey, { source: shop, setNumbers: ['1', '2', '3', '4'] });
    expect(tooMany.status).toBe(400);
    expect(capturePage).not.toHaveBeenCalled();
  });

  it('opens the shop in the local browser, and says where the key comes from when Gemini fails', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    const res = await teach(withKey, { source: shop, setNumbers: ['31393', '42115'] });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe(
      'Teaching failed. Check that GEMINI_API_KEY is set to a working Gemini key on this PC, then restart the local service.'
    );
    expect(capturePage.mock.calls.map((c) => c[0])).toEqual([
      'https://93.184.216.34/s?q=31393',
      'https://93.184.216.34/s?q=42115',
    ]);
  });

  it('passes every other request back to the host untouched', async () => {
    const res = await fetch(`${base}/api/planned-sets/abc`);
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('Not found (host)');
    expect(passedOn).toHaveBeenCalledWith('/api/planned-sets/abc', undefined);
  });
});
