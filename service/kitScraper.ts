// The local service's PriceScraper (lib/server-api.ts) on desktop-kit's shared
// Scraper: what the Electron app's PlaywrightScraper (desktop/src/scraper/
// engine.ts) does in its own browser, read with the same recipes and in-page
// helpers (shop-teacher/browser), so the service and the desktop app read a
// shop alike.
//
// The kit drives the browser over Playwright's pipe, never a debugging port.
// The settings the desktop README explains each fix a real block and are kept:
// a real window parked off-screen (Cloudflare never cleared headless), an
// en-US browser (Amazon.de serves a Hungarian or German one its 503 page), a
// persistent profile per browser, one page at a time with a person-paced pause
// before each load. Playwright's own Chromium ("the staged Chromium") comes
// first, as in the desktop app, because Amazon served its 503 page to the
// installed Chrome; the installed Edge, then Chrome, read the page when it is
// not there.

import path from 'node:path';
import type { Page } from 'playwright-core';
import {
  isScraperError,
  Scraper,
  type BrowserPlan,
  type PageSession,
  type ScraperOptions,
} from 'desktop-kit/scraper';
import {
  capturePage as captureOpenPage,
  GENERIC_CONSENT,
  readPagePrice,
  readSearchCards,
} from 'shop-teacher/browser';
import { builtinRecipeFor } from '../lib/builtinRecipes.js';
import {
  parseRecipe,
  rankCards,
  type RecipeTestResult,
  type ScrapeRecipe,
  type ScrapedCard,
} from '../lib/scrapeRecipe.js';
import { scraperUnavailable } from '../lib/scraperErrors.js';
import type { PageCapture, PriceScraper, ScrapedPrice } from '../lib/server-api.js';

export const BROWSER_PLAN: BrowserPlan = { default: ['bundled', 'msedge', 'chrome'] };
/** A search page's result cards appear after its scripts run. */
const RESULTS_WAIT_MS = 10_000;
const PRODUCT_PRICE_WAIT_MS = 8_000;
const SETTLE_MS = 6_000;
const MAX_PRODUCT_PAGES = 2;

/** The part of desktop-kit's Scraper this module uses (tests pass a fake). */
export interface PageRunner {
  withPage<T>(url: string, work: (session: PageSession) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface KitPriceScraperOptions {
  /** The service's own folder: the browsers' profiles go in `<dataDir>/browsers`. */
  dataDir: string;
  warn?: (line: string) => void;
  /** Tests: the kit's options (headless, a launch of their own, no pauses). */
  scraperOptions?: Partial<ScraperOptions>;
  /** Tests: a page runner instead of the kit's Scraper. */
  runner?: PageRunner;
}

export interface KitPriceScraper extends PriceScraper {
  fetchPageHtml(url: string): Promise<string | null>;
  capturePage(url: string, focus: string): Promise<PageCapture | null>;
  testRecipe(url: string, setNumber: string, recipe: ScrapeRecipe): Promise<RecipeTestResult>;
  close(): Promise<void>;
}

export function createKitPriceScraper(o: KitPriceScraperOptions): KitPriceScraper {
  const runner: PageRunner =
    o.runner ??
    new Scraper({
      profileRoot: path.join(o.dataDir, 'browsers'),
      browsers: BROWSER_PLAN,
      locale: 'en-US',
      warn: o.warn,
      ...o.scraperOptions,
    });
  const warn = o.warn ?? ((line: string) => console.warn(line));
  // Cookies a recipe asks for, once per browser profile (the profile keeps them).
  const cookiesSet = new Set<string>();

  /** A page job; a browser that did not start ends the whole refresh with the reason (lib/scraperErrors.ts). */
  const withPage = async <T>(url: string, work: (s: PageSession) => Promise<T>): Promise<T> => {
    try {
      return await runner.withPage(url, work);
    } catch (e) {
      if (isScraperError(e, 'browser-did-not-start'))
        throw scraperUnavailable(
          `The local service's browser did not start: ${e.message.split('\n')[0]}`
        );
      throw e;
    }
  };

  const runRecipe = async (
    s: PageSession,
    url: string,
    setNumber: string,
    recipe: ScrapeRecipe
  ): Promise<RecipeTestResult> => {
    const page = s.page;
    const result: RecipeTestResult = {
      price: null,
      url: null,
      cardsFound: 0,
      matched: 0,
      titles: [],
      blocked: false,
    };

    if (recipe.cookies?.length) {
      const fresh = recipe.cookies.filter(
        (c) => !cookiesSet.has(`${s.browser}|${c.domain}|${c.name}`)
      );
      if (fresh.length) {
        await page.context().addCookies(fresh.map((c) => ({ ...c, path: '/' })));
        fresh.forEach((c) => cookiesSet.add(`${s.browser}|${c.domain}|${c.name}`));
      }
    }

    const opened = await s.open(url, { consent: recipe.consentSelector });
    if (!opened.ok) {
      warn(`${s.shop}: ${opened.reason}${opened.status ? ` (HTTP ${opened.status})` : ''}`);
      return { ...result, blocked: true };
    }
    await page.waitForSelector(recipe.resultSelector, { timeout: RESULTS_WAIT_MS }).catch(() => {});

    let cards: ScrapedCard[];
    try {
      cards = await readSearchCards(page, recipe);
    } catch (e) {
      // A taught recipe can carry a selector the browser rejects outright.
      return {
        ...result,
        titles: [`selector error: ${String((e as Error)?.message || e).slice(0, 160)}`],
      };
    }

    const ranked = rankCards(cards, setNumber, recipe);
    result.cardsFound = cards.length;
    result.matched = ranked.length;
    result.titles = cards
      .slice(0, 8)
      .map((c) => `${c.priceText ?? 'no price'} | ${c.title.slice(0, 100)}`);
    const absolute = (href: string | null) => {
      if (!href) return null;
      try {
        return new URL(href, page.url()).toString();
      } catch {
        return null;
      }
    };
    // The listing's own title and image travel with the price, so the app can
    // name and picture a set that LEGO.com and Brickset know nothing about.
    const identity = (card: { title: string; image?: string | null }) => ({
      title: card.title || null,
      image: card.image ?? null,
    });

    let productPages = 0;
    for (const card of ranked) {
      if (card.price != null)
        return { ...result, ...identity(card), price: card.price, url: absolute(card.href) };
      // The best match shows no price in the results: read its product page.
      const link = absolute(card.href);
      if (!recipe.productPagePriceSelector || !link || productPages >= MAX_PRODUCT_PAGES) continue;
      productPages++;
      if (!(await s.open(link, { consent: recipe.consentSelector })).ok) continue;
      await page
        .waitForSelector(recipe.productPagePriceSelector, { timeout: PRODUCT_PRICE_WAIT_MS })
        .catch(() => {});
      const price = await readPagePrice(
        page,
        recipe.productPagePriceSelector,
        recipe.decimalSeparator
      );
      if (price != null) return { ...result, ...identity(card), price, url: link };
    }
    return result;
  };

  /** Opens a page with the generic consent step and lets it settle; null when it was blocked or failed. */
  const settled = async (s: PageSession, url: string): Promise<Page | null> => {
    if (!(await s.open(url, { consent: GENERIC_CONSENT })).ok) return null;
    const page = s.page;
    // LEGO.com renders its price client-side; give it a moment.
    await page.waitForLoadState('networkidle', { timeout: SETTLE_MS }).catch(() => {});
    return page;
  };

  return {
    async scrapePrice(source, setNumber): Promise<ScrapedPrice | null> {
      const url = source.urlTemplate.replace('{setNumber}', encodeURIComponent(setNumber));
      // A taught recipe wins over a built-in one for the same host.
      const recipe = parseRecipe(source.scraper) ?? builtinRecipeFor(url);
      if (!recipe) {
        warn(`No scraping recipe for source ${source.id}; teach it first.`);
        return null;
      }
      const r = await withPage(url, (s) => runRecipe(s, url, setNumber, recipe));
      return r.price != null
        ? { price: r.price, url: r.url, title: r.title ?? null, image: r.image ?? null }
        : null;
    },

    fetchPageHtml(url) {
      return withPage(url, async (s) => {
        const page = await settled(s, url);
        return page ? page.content() : null;
      });
    },

    capturePage(url, focus) {
      return withPage(url, async (s) => {
        const page = await settled(s, url);
        return page ? captureOpenPage(page, focus, { before: 15_000 }) : null;
      });
    },

    testRecipe(url, setNumber, recipe) {
      return withPage(url, (s) => runRecipe(s, url, setNumber, recipe));
    },

    close: () => runner.close(),
  };
}
