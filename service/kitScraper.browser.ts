// The service's scraper on desktop-kit's Scraper with a real browser, against
// fixture pages served on 127.0.0.1 (never a live shop). Playwright starts the
// browser over its pipe; no debugging port. Run on a PC with the browser:
//
//   npm run test:service-browser                      (the installed Edge)
//   $env:LT_BROWSER='bundled'; npm run test:service-browser   (Playwright's Chromium)

import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BrowserChoice } from 'desktop-kit/scraper';
import type { ScrapeRecipe } from '../lib/scrapeRecipe';
import type { PriceSource } from '../src/types';
import { createKitPriceScraper, type KitPriceScraper } from './kitScraper';

const CHOICE = (process.env.LT_BROWSER ?? 'msedge') as BrowserChoice;

const RECIPE: ScrapeRecipe = {
  version: 1,
  resultSelector: '.card',
  titleSelector: '.title',
  priceSelector: '.price',
  linkSelector: 'a.title',
  decimalSeparator: ',',
  requireWord: 'lego',
  productPagePriceSelector: '#product-price',
  consentSelector: '#accept-cookies',
};

const page = (body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture shop</title></head><body>${body}</body></html>`;

const SEARCH: Record<string, string> = {
  '10497': `
    <div id="consent"><button id="accept-cookies" onclick="this.parentNode.remove()">Accept</button></div>
    <div class="card"><a class="title" href="/p/40000">Light kit for LEGO 10497 Galaxy Explorer, with batteries</a><span class="price">5,99 €</span></div>
    <div class="card"><a class="title" href="/p/10497">LEGO Icons Galaxy Explorer 10497</a><span class="price">99,99 €</span><img src="/img/10497.png"></div>
    <div class="card"><a class="title" href="/p/x">Bricks Galaxy Explorer 10497 lights kit</a><span class="price">19,99 €</span></div>`,
  // The set's card shows no price in the results: its product page has it.
  '21348': `<div class="card"><a class="title" href="/p/21348">LEGO Ideas Dungeons 21348</a></div>`,
  // Rendered by the page's script, as a shop's results often are.
  '42115': `<div id="results"></div><script>
    setTimeout(() => { document.getElementById('results').innerHTML =
      '<div class="card"><a class="title" href="/p/42115">LEGO Technic Lamborghini 42115</a><span class="price">349,00 €</span></div>'; }, 300);
  </script>`,
};

describe(`the service's kit scraper with ${CHOICE}, on fixture pages on 127.0.0.1`, () => {
  let server: http.Server;
  let base = '';
  let scraper: KitPriceScraper;
  let profiles = '';
  const languages: string[] = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      languages.push(String(req.headers['accept-language'] ?? ''));
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const send = (status: number, html: string) => {
        res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
      };
      if (url.pathname === '/search')
        return send(200, page(SEARCH[url.searchParams.get('q') ?? ''] ?? ''));
      if (url.pathname === '/p/21348')
        return send(
          200,
          page('<h1>LEGO Ideas Dungeons 21348</h1><span id="product-price">319,99 €</span>')
        );
      if (url.pathname === '/lego/10497')
        return send(
          200,
          page(
            '<h1>Galaxy Explorer</h1><script>document.write("<p id=lang>" + navigator.language + "</p>")</script><p class="price">99,99 €</p>'
          )
        );
      if (url.pathname.startsWith('/img/')) {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end();
      }
      send(404, page('Not found'));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    profiles = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-kit-scraper-'));
    scraper = createKitPriceScraper({
      dataDir: profiles,
      warn: () => {},
      scraperOptions: {
        browsers: { default: [CHOICE] },
        headless: true,
        pace: { minMs: 0, maxMs: 0 },
      },
    });
  }, 60_000);

  afterAll(async () => {
    await scraper?.close();
    await new Promise<void>((r) => server.close(() => r()));
    fs.rmSync(profiles, { recursive: true, force: true });
  });

  const source = (): PriceSource => ({
    id: 'fixture',
    name: 'Fixture shop',
    urlTemplate: `${base}/search?q={setNumber}`,
    currency: 'EUR',
    color: '#000000',
    scraper: RECIPE,
  });

  it("reads the set's own card, not an add-on's, past the cookie banner", async () => {
    const price = await scraper.scrapePrice(source(), '10497');
    expect(price).toEqual({
      price: 99.99,
      url: `${base}/p/10497`,
      title: 'LEGO Icons Galaxy Explorer 10497',
      image: `${base}/img/10497.png`,
    });
  }, 60_000);

  it('reads the product page when the card shows no price', async () => {
    expect(await scraper.scrapePrice(source(), '21348')).toMatchObject({
      price: 319.99,
      url: `${base}/p/21348`,
    });
  }, 60_000);

  it('waits for results a script renders', async () => {
    expect(await scraper.scrapePrice(source(), '42115')).toMatchObject({ price: 349 });
  }, 60_000);

  it('finds nothing when the shop lists nothing', async () => {
    expect(await scraper.scrapePrice(source(), '99999')).toBeNull();
  }, 60_000);

  it('reads a page as an en-US browser, for the set details routes', async () => {
    const html = await scraper.fetchPageHtml(`${base}/lego/10497`);
    expect(html).toContain('Galaxy Explorer');
    expect(html).toContain('<p id="lang">en-US</p>');
    expect(languages.at(-1)).toMatch(/^en-US/);
  }, 60_000);

  it('captures a page for teaching', async () => {
    const capture = await scraper.capturePage(`${base}/lego/10497`, '99,99');
    expect(capture?.html).toContain('99,99');
    expect(capture?.finalUrl).toBe(`${base}/lego/10497`);
  }, 60_000);
});
