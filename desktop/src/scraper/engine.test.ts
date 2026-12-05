import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext } from 'playwright';
import { PlaywrightScraper, type Launch } from './engine';
import { isScraperUnavailable } from '../../../lib/scraperErrors';

// No real browser: the launch is a stub. A page that loads nothing makes
// fetchPageHtml answer null once the browser is up.
const fakeContext = (): BrowserContext => {
  const page = { goto: async () => null, title: async () => '' };
  return {
    pages: () => [page],
    newPage: async () => page,
    close: async () => {},
  } as unknown as BrowserContext;
};

describe('PlaywrightScraper when the browser does not start', () => {
  let scraper: PlaywrightScraper | null = null;
  afterEach(async () => {
    await scraper?.close();
    scraper = null;
  });

  it('rejects every queued page as scraper-unavailable, with the reason, after one launch', async () => {
    const calls: number[] = [];
    const launch: Launch = async (_dir, timeoutMs) => {
      calls.push(timeoutMs);
      throw new Error(
        'browserType.launchPersistentContext: Timeout 60000ms exceeded.\nCall log: ...'
      );
    };
    scraper = new PlaywrightScraper('profile', { launch });
    const first = scraper.fetchPageHtml('https://www.lego.com/hu-hu/product/99992');
    const second = scraper.fetchPageHtml('https://www.lego.com/en-us/product/99992');
    const e1 = await first.catch((e) => e);
    const e2 = await second.catch((e) => e);
    expect(isScraperUnavailable(e1)).toBe(true);
    expect(e1.message).toBe(
      'The desktop browser did not start: browserType.launchPersistentContext: Timeout 60000ms exceeded.'
    );
    // the page queued behind the failed launch fails at once, without a launch of its own
    expect(isScraperUnavailable(e2)).toBe(true);
    expect(calls).toEqual([60_000]);
  });

  it('launches again once the retry window has passed, and the queue still works', async () => {
    let t = 0;
    let fail = true;
    let launches = 0;
    const launch: Launch = async () => {
      launches += 1;
      if (fail) throw new Error('spawn failed');
      return fakeContext();
    };
    scraper = new PlaywrightScraper('profile', { launch, launchRetryMs: 1000, now: () => t });
    await expect(scraper.fetchPageHtml('https://example.test/a')).rejects.toThrow(
      'The desktop browser did not start: spawn failed'
    );
    t = 500;
    await expect(scraper.fetchPageHtml('https://example.test/b')).rejects.toThrow(/did not start/);
    expect(launches).toBe(1);
    t = 2000;
    fail = false;
    await expect(scraper.fetchPageHtml('https://example.test/c')).resolves.toBeNull();
    expect(launches).toBe(2);
  });
});

describe('PlaywrightScraper.fetchFreshPageHtml', () => {
  let root = '';
  let scraper: PlaywrightScraper | null = null;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'engine-test-'));
  });
  afterEach(async () => {
    await scraper?.close();
    scraper = null;
    rmSync(root, { recursive: true, force: true });
  });

  /** A stub session whose page answers `status`, recording what is done with it. */
  const freshSession = (status: number, calls: string[]) => {
    const context = {
      pages: () => [page],
      newPage: async () => page,
      clearCookies: async () => void calls.push('clear cookies'),
      close: async () => void calls.push('close'),
    };
    const page = {
      goto: async (url: string) => {
        calls.push(`goto ${url}`);
        return url === 'about:blank' ? null : { status: () => status };
      },
      title: async () => 'LEGO - Tesco',
      locator: () => ({ count: async () => 0 }),
      waitForLoadState: async () => {},
      content: async () => '<html>the page</html>',
      evaluate: async () => void calls.push('clear storage'),
      context: () => context,
    };
    return context as unknown as BrowserContext;
  };

  const noPause = async () => {};

  it('reads in its own session in a new temporary profile, and forgets the read', async () => {
    const calls: string[] = [];
    const dirs: string[] = [];
    const launchFresh: Launch = async (dir, timeoutMs) => {
      expect(existsSync(dir)).toBe(true);
      expect(timeoutMs).toBe(60_000);
      dirs.push(dir);
      return freshSession(200, calls);
    };
    const launch: Launch = async () => {
      throw new Error('the usual browser is not used');
    };
    scraper = new PlaywrightScraper('profile', {
      launch,
      launchFresh,
      freshProfileRoot: root,
      pause: noPause,
    });
    const url = 'https://bevasarlas.tesco.hu/shop/hu-HU/search?query=10370';
    expect(await scraper.fetchFreshPageHtml(url)).toBe('<html>the page</html>');
    expect(await scraper.fetchFreshPageHtml(url)).toBe('<html>the page</html>');
    const oneRead = [`goto ${url}`, 'clear storage', 'goto about:blank', 'clear cookies'];
    expect(calls).toEqual([...oneRead, ...oneRead]);
    // one session for both reads, in a profile of its own under the given root
    expect(dirs).toHaveLength(1);
    expect(dirs[0].startsWith(join(root, 'brick-tracker-'))).toBe(true);

    await scraper.close();
    expect(calls.at(-1)).toBe('close');
    expect(readdirSync(root)).toEqual([]);
  });

  it('answers null for a refused page, still forgetting it', async () => {
    const calls: string[] = [];
    scraper = new PlaywrightScraper('profile', {
      launchFresh: async () => freshSession(403, calls),
      freshProfileRoot: root,
      pause: noPause,
    });
    expect(await scraper.fetchFreshPageHtml('https://bevasarlas.tesco.hu/x')).toBeNull();
    expect(calls.slice(-2)).toEqual(['goto about:blank', 'clear cookies']);
  });

  it('fails only the read when Edge does not start, removing its profile, and tries again later', async () => {
    let starts = 0;
    const launchFresh: Launch = async () => {
      starts += 1;
      throw new Error("Chromium distribution 'msedge' is not found\nRun npx playwright install");
    };
    scraper = new PlaywrightScraper('profile', {
      launch: async () => fakeContext(),
      launchFresh,
      freshProfileRoot: root,
      pause: noPause,
    });
    const failed = await scraper
      .fetchFreshPageHtml('https://bevasarlas.tesco.hu/x')
      .catch((e) => e);
    expect(failed.message).toBe(
      "Microsoft Edge did not start: Chromium distribution 'msedge' is not found"
    );
    expect(isScraperUnavailable(failed)).toBe(false);
    expect(readdirSync(root)).toEqual([]);
    // the usual browser still reads
    await expect(scraper.fetchPageHtml('https://example.test/a')).resolves.toBeNull();
    await expect(scraper.fetchFreshPageHtml('https://bevasarlas.tesco.hu/x')).rejects.toThrow(
      /did not start/
    );
    expect(starts).toBe(2);
  });

  it('carries the error Edge failed with as the cause of the start error', async () => {
    const original = new Error(
      "Chromium distribution 'msedge' is not found\nRun npx playwright install"
    );
    scraper = new PlaywrightScraper('profile', {
      launch: async () => fakeContext(),
      launchFresh: async () => {
        throw original;
      },
      freshProfileRoot: root,
      pause: noPause,
    });
    const failed = await scraper
      .fetchFreshPageHtml('https://bevasarlas.tesco.hu/x')
      .catch((e) => e);
    expect(failed).toBeInstanceOf(Error);
    expect(failed.message).toMatch(/^Microsoft Edge did not start: /);
    expect(failed.cause).toBe(original);
  });
});
