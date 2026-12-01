// The lt-lookup routes over a fake scraper: the shared routes read the pages it
// returns, only the five lookup routes are reachable, and nothing here opens a
// browser or the network.

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PriceScraper } from '../lib/server-api.js';
import { isLookupRoute, lookupRoutes } from './lookupService';

const LEGO_PAGE = `<h1 data-test="product-overview-name">Grey Wolf</h1>
  <meta property="og:image" content="https://x/img.png">
  <script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","price":"16999","priceCurrency":"HUF"}}</script>`;

describe('which requests lt-lookup answers', () => {
  it('takes the set lookup, image and price routes', () => {
    expect(isLookupRoute('GET', '/api/lego/31393?skipImage=true')).toBe(true);
    expect(isLookupRoute('GET', '/api/minifigures/71045')).toBe(true);
    expect(isLookupRoute('POST', '/api/batch-images')).toBe(true);
    expect(isLookupRoute('POST', '/api/prices/31393')).toBe(true);
    expect(isLookupRoute('POST', '/api/prices-batch')).toBe(true);
  });

  it('leaves every other route, and the wrong method, to the host', () => {
    expect(isLookupRoute('POST', '/api/teach-source')).toBe(false);
    expect(isLookupRoute('GET', '/api/session/token')).toBe(false);
    expect(isLookupRoute('GET', '/api/planned-sets/abc')).toBe(false);
    expect(isLookupRoute('GET', '/api/last-chance')).toBe(false);
    expect(isLookupRoute('GET', '/api/exchange-rates')).toBe(false);
    expect(isLookupRoute('POST', '/api/lego/31393')).toBe(false);
    expect(isLookupRoute('GET', '/api/prices-batch')).toBe(false);
    expect(isLookupRoute('GET', '/api/lego/31393/extra')).toBe(false);
    expect(isLookupRoute(undefined, undefined)).toBe(false);
  });
});

describe('the lt-lookup routes', () => {
  const pages = vi.fn(async (url: string) => (url.includes('lego.com') ? LEGO_PAGE : null));
  const scraper: PriceScraper = {
    scrapePrice: vi.fn(async () => null),
    fetchPageHtml: pages,
  };
  const passedOn = vi.fn();
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    const handle = lookupRoutes(scraper);
    server = http.createServer((req, res) =>
      handle(req, res, (err) => {
        passedOn(req.url, err);
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found (host)' }));
      })
    );
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("reads a set's details from LEGO.com in the local browser, no AI", async () => {
    const res = await fetch(`${base}/api/lego/31393`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      name: 'Grey Wolf',
      priceHuf: 16999,
      image: 'https://x/img.png',
      url: 'https://www.lego.com/hu-hu/product/31393',
    });
    expect(pages.mock.calls.map((c) => c[0])).toEqual([
      'https://www.lego.com/hu-hu/product/31393',
      'https://www.lego.com/en-us/product/31393',
    ]);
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

  it('passes every other request back to the host untouched', async () => {
    const res = await fetch(`${base}/api/teach-source`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('Not found (host)');
    expect(passedOn).toHaveBeenCalledWith('/api/teach-source', undefined);
  });
});
