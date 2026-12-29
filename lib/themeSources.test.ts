// Where a set's theme is read from (LT.THEME-AUTO): the LEGO.com product page (the en-us one the
// local browser reads), Brickset's set page, the wait after Brickset's 429 and the theme-only read
// the page's backfill asks. Every page is a saved copy (lib/fixtures/lego, lib/fixtures/brickset,
// trimmed from the real ones read on 29 Dec 2026, or a small synthetic one that says so); nothing
// here reaches the network.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const axiosGets = vi.hoisted(() => [] as string[]);
const axiosAnswers = vi.hoisted(() => ({
  next: [] as Array<{ data?: string; status?: number; retryAfter?: string; noAnswer?: boolean }>,
}));
vi.mock('axios', () => ({
  default: {
    get: async (url: string) => {
      axiosGets.push(url);
      const answer = axiosAnswers.next.shift();
      if (!answer) throw new Error(`not in this spec: ${url}`);
      // A timeout or a dropped connection: an error with no response, so no status.
      if (answer.noAnswer) throw new Error('timeout of 7000ms exceeded');
      if (answer.status && answer.status !== 200) {
        throw Object.assign(new Error(`status ${answer.status}`), {
          response: {
            status: answer.status,
            headers: answer.retryAfter ? { 'retry-after': answer.retryAfter } : {},
          },
        });
      }
      return { data: answer.data ?? '' };
    },
  },
}));

import {
  parseBricksetSetPage,
  parseLegoProductPage,
  retryAfterMs,
  scrapeSetTheme,
  ThemeReadFailed,
} from './server-api.js';

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');

const links = (...items: Array<[string, string]>) =>
  `<link rel="canonical" href="https://www.lego.com/en-us/product/x-1"><h1 data-test="product-overview-name">X</h1><ul>${items
    .map(
      ([name, href]) =>
        `<li><a data-test="product-overview-category-${name}" href="${href}">${name}</a></li>`
    )
    .join('')}</ul>`;

afterEach(() => {
  axiosGets.length = 0;
  axiosAnswers.next.length = 0;
  vi.useRealTimers();
});

describe("a LEGO.com product page's theme", () => {
  it('is the theme link among the overview links, as the real en-us page of 75192 has it', () => {
    const page = parseLegoProductPage(fixture('lego/product-en-us-75192.html'));
    expect(page.theme).toBe('Star Wars');
    expect(page.isProduct).toBe(true);
    expect(page.name).toBe('Millennium Falcon™');
    expect(page.image).toContain('75192_Prod.png');
  });

  it('skips the category links (/categories/), which are not themes', () => {
    const html = links(
      ['Adults Welcome', '/en-us/categories/adults-welcome'],
      ['Technic™', '/en-us/themes/technic']
    );
    expect(parseLegoProductPage(html).theme).toBe('Technic');
  });

  it("falls back to the breadcrumb's theme item when the page has no overview links", () => {
    const html = `<link rel="canonical" href="https://www.lego.com/en-us/product/x-1">
      <script type="application/ld+json">{"@type":"BreadcrumbList","itemListElement":[
        {"@type":"ListItem","position":1,"name":"Home","item":"https://www.lego.com/"},
        {"@type":"ListItem","position":2,"name":"Ideas","item":"https://www.lego.com/en-us/themes/ideas"},
        {"@type":"ListItem","position":3,"name":"X"}]}</script>`;
    expect(parseLegoProductPage(html).theme).toBe('Ideas');
  });

  it('files a set LEGO lists under Minifigures and a theme under the theme', () => {
    const html = links(
      ['Minifigures', '/en-us/themes/minifigures'],
      ['Star Wars™', '/en-us/themes/star-wars']
    );
    expect(parseLegoProductPage(html).theme).toBe('Star Wars');
    // Minifigures alone is a theme of its own.
    expect(parseLegoProductPage(links(['Minifigures', '/en-us/themes/minifigures'])).theme).toBe(
      'Minifigures'
    );
  });

  it('puts the names LEGO spells its own way on the names the app groups by', () => {
    const themeOf = (name: string) => parseLegoProductPage(links([name, '/en-us/themes/x'])).theme;
    expect(themeOf('Star Wars™')).toBe('Star Wars');
    expect(themeOf('LEGO® Icons')).toBe('Icons');
    expect(themeOf('Batman™')).toBe('DC / Batman');
    expect(themeOf('DC')).toBe('DC / Batman');
    expect(themeOf('Marvel')).toBe('Marvel');
    expect(themeOf('Creator 3-in-1')).toBe('Creator 3-in-1');
  });

  it('is empty for a retired set whose page names no theme, and for the not-found page', () => {
    const retired = parseLegoProductPage(fixture('lego/product-retired-no-theme.html'));
    expect(retired.isProduct).toBe(true);
    expect(retired.theme).toBe('');
    const notFound =
      '<h1>OH BRICKS!</h1><a href="/en-us/themes/star-wars" data-test="product-overview-category-Star Wars">Star Wars</a>';
    expect(parseLegoProductPage(notFound)).toMatchObject({ isProduct: false, theme: '' });
  });
});

describe("a Brickset page's theme", () => {
  it('is the Theme row of the real page of 75192, not its Theme group or Subtheme', () => {
    expect(parseBricksetSetPage(fixture('brickset/set-75192-1.html'))).toEqual({
      name: 'Millennium Falcon',
      image: 'https://images.brickset.com/sets/images/75192-1.jpg',
      priceEur: 849.99,
      theme: 'Star Wars',
    });
  });

  it('puts the name Brickset spells its own way on the one the app groups by', () => {
    const themeOf = (name: string) =>
      parseBricksetSetPage(`<h1>1 N</h1><dl><dt>Theme</dt><dd><a>${name}</a></dd></dl>`).theme;
    expect(themeOf('Marvel Super Heroes')).toBe('Marvel');
    expect(themeOf('Collectable Minifigures')).toBe('Minifigures');
    expect(themeOf('Icons')).toBe('Icons');
  });
});

describe("Brickset's 429", () => {
  it('waits what Retry-After says, at most the cap', () => {
    expect(retryAfterMs('15')).toBe(15_000);
    expect(retryAfterMs(' 3 ')).toBe(3_000);
    expect(retryAfterMs('0')).toBe(0);
    expect(retryAfterMs('600')).toBe(15_000);
    expect(retryAfterMs('600', 60_000)).toBe(60_000);
    expect(retryAfterMs(['7', '9'])).toBe(7_000);
  });

  it('reads an HTTP date as the time left until it, never below zero', () => {
    const now = Date.parse('2026-12-29T10:00:00Z');
    expect(retryAfterMs('Tue, 29 Dec 2026 10:00:08 GMT', 15_000, now)).toBe(8_000);
    expect(retryAfterMs('Tue, 29 Dec 2026 09:00:00 GMT', 15_000, now)).toBe(0);
  });

  it('is null when there is no usable header', () => {
    expect(retryAfterMs(undefined)).toBeNull();
    expect(retryAfterMs('')).toBeNull();
    expect(retryAfterMs('soon')).toBeNull();
  });

  it('is waited out once, then the page is read again', async () => {
    vi.useFakeTimers();
    axiosAnswers.next.push(
      { status: 429, retryAfter: '2' },
      { data: fixture('brickset/set-75192-1.html') }
    );
    const theme = scrapeSetTheme('75192', null);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(await theme).toBe('Star Wars');
    expect(axiosGets).toEqual([
      'https://brickset.com/sets/75192-1',
      'https://brickset.com/sets/75192-1',
    ]);
  });

  // LT.THEME-AUTO.FIX2: a read that could not be made is a failed read (ThemeReadFailed, which the
  // route answers with 502), never the "no theme" an answered page gives.
  it('is not waited out a second time: the read has failed', async () => {
    vi.useFakeTimers();
    axiosAnswers.next.push({ status: 429, retryAfter: '1' }, { status: 429, retryAfter: '1' });
    const theme = scrapeSetTheme('75192', null);
    const failed = expect(theme).rejects.toThrow(ThemeReadFailed);
    await vi.advanceTimersByTimeAsync(10_000);
    await failed;
    await expect(theme).rejects.toThrow(/status 429/);
    expect(axiosGets).toHaveLength(2);
  });

  it('is not retried for another status: the read has failed', async () => {
    axiosAnswers.next.push({ status: 500 });
    const theme = scrapeSetTheme('75192', null);
    await expect(theme).rejects.toBeInstanceOf(ThemeReadFailed);
    await expect(theme).rejects.toThrow(/status 500/);
    expect(axiosGets).toHaveLength(1);
  });
});

describe('the theme-only read (scrapeSetTheme)', () => {
  it("is the en-us LEGO.com page's theme, with no Brickset read", async () => {
    const read = vi.fn(async () => fixture('lego/product-en-us-75192.html'));
    expect(await scrapeSetTheme('75192', read)).toBe('Star Wars');
    expect(read.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      'https://www.lego.com/en-us/product/75192',
    ]);
    expect(axiosGets).toEqual([]);
  });

  it("goes to Brickset when LEGO.com's page names none (a retired set)", async () => {
    const read = vi.fn(async () => fixture('lego/product-retired-no-theme.html'));
    axiosAnswers.next.push({ data: fixture('brickset/set-75192-1.html') });
    expect(await scrapeSetTheme('10179', read)).toBe('Star Wars');
    expect(axiosGets).toEqual(['https://brickset.com/sets/10179-1']);
  });

  it('asks Brickset through the browser when the plain request fails, and not without a browser', async () => {
    const read = vi.fn(async (url: string) =>
      url.includes('brickset') ? fixture('brickset/set-75192-1.html') : null
    );
    axiosAnswers.next.push({ status: 500 });
    expect(await scrapeSetTheme('75192', read)).toBe('Star Wars');
    expect(read).toHaveBeenCalledTimes(2);
    axiosAnswers.next.push({ status: 500 });
    await expect(scrapeSetTheme('75192', null)).rejects.toBeInstanceOf(ThemeReadFailed);
  });

  it('is a failed read when the plain request and the browser both get no page', async () => {
    const read = vi.fn(async () => null);
    axiosAnswers.next.push({ status: 503 });
    await expect(scrapeSetTheme('75192', read)).rejects.toThrow(/status 503/);
    // LEGO.com's page, then the same Brickset page through the browser.
    expect(read.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      'https://www.lego.com/en-us/product/75192',
      'https://brickset.com/sets/75192-1',
    ]);
  });

  it('is a failed read for a timeout or a dropped connection (no status), not a missing theme', async () => {
    axiosAnswers.next.push({ noAnswer: true });
    const failed = scrapeSetTheme('75192', null);
    await expect(failed).rejects.toBeInstanceOf(ThemeReadFailed);
    await expect(failed).rejects.toThrow(/no answer/);
    // A 200 whose body is no page at all is no read either.
    axiosAnswers.next.push({ data: '' });
    await expect(scrapeSetTheme('75192', null)).rejects.toBeInstanceOf(ThemeReadFailed);
  });

  it("is a failed read when LEGO.com's page names no theme and Brickset cannot be read", async () => {
    const read = vi.fn(async (url: string) =>
      url.includes('lego.com') ? fixture('lego/product-retired-no-theme.html') : null
    );
    axiosAnswers.next.push({ status: 500 });
    await expect(scrapeSetTheme('10179', read)).rejects.toBeInstanceOf(ThemeReadFailed);
  });

  it('is empty when no source names one', async () => {
    axiosAnswers.next.push({ data: '<h1>1 N</h1>' });
    expect(await scrapeSetTheme('75192', null)).toBe('');
  });

  it('is empty when Brickset answers 404 (it does not know the set), and the browser is not asked', async () => {
    const read = vi.fn(async () => null);
    axiosAnswers.next.push({ status: 404 });
    expect(await scrapeSetTheme('99999', read)).toBe('');
    expect(axiosGets).toEqual(['https://brickset.com/sets/99999-1']);
    // Only LEGO.com's page was asked of the browser, never Brickset's.
    expect(read.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      'https://www.lego.com/en-us/product/99999',
    ]);
    axiosAnswers.next.push({ status: 404 });
    expect(await scrapeSetTheme('99999', null)).toBe('');
  });
});
