import { describe, expect, it, vi } from 'vitest';
import {
  brickBudgetBase,
  brickBudgetLink,
  fetchMagazineCatalog,
  issueName,
  magazinePrice,
  magazineView,
  MAGAZINES_URL,
  markMagazinesSeen,
  readCatalog,
  readIssue,
  readLine,
  type MagazineIssue,
} from './magazines';

const issue = (id: string, extra: Partial<MagazineIssue> = {}): MagazineIssue => ({
  id,
  sectionKey: 'batman',
  series: 'LEGO Batman',
  title: `LEGO Batman ${id}`,
  issueNumber: 47,
  issueYear: 2026,
  releaseDate: '2026-12-01',
  priceEur: 6.99,
  status: 'available',
  firstSeenAt: '2026-12-01T04:10:00.000Z',
  wanted: false,
  copies: 0,
  ...extra,
});

/** An issue as bt-magazines answers it: BrickBudget's marks as objects, more fields than the page uses. */
const served = (id: string, extra: Record<string, unknown> = {}) => ({
  ...issue(id),
  copies: undefined,
  url: 'https://shop.example/p',
  stock: 3,
  bought: null,
  wanted: null,
  ...extra,
});

describe('the service catalog', () => {
  it("reads an issue with BrickBudget's marks, and drops what is not one", () => {
    expect(readIssue(served('6112'))).toEqual(issue('6112'));
    expect(
      readIssue(served('6112', { wanted: { on: true, at: 'a' }, bought: { at: 'b', copies: 2 } }))
    ).toMatchObject({ wanted: true, copies: 2 });
    expect(readIssue(served('6112', { wanted: { on: false, at: 'a' } }))?.wanted).toBe(false);
    expect(readIssue(served('6112', { bought: { copies: 500 } }))?.copies).toBe(99);
    expect(readIssue(served('6112', { id: '../x' }))).toBeNull();
    expect(readIssue(served('6112', { title: '' }))).toBeNull();
    expect(readIssue(null)).toBeNull();
    expect(readIssue(served('6112', { status: 'gone' }))?.status).toBe('available');
  });

  it('reads GET /catalog, keeping its new issues', () => {
    const raw = {
      issues: [served('1'), { id: 'bad' }],
      lastSuccessAt: '2026-12-12T03:10:00.000Z',
      unseen: ['1', 7],
      sections: {},
    };
    expect(readCatalog(raw)).toEqual({
      issues: [issue('1')],
      lastSuccessAt: '2026-12-12T03:10:00.000Z',
      unseen: ['1'],
    });
    expect(readCatalog({ issues: 'no' })).toBeNull();
  });

  it('asks this PC service, and is null when none answers', async () => {
    const ok = vi.fn(
      async (_url: string) =>
        new Response(JSON.stringify({ issues: [served('1')], lastSuccessAt: null, unseen: [] }))
    );
    expect(await fetchMagazineCatalog(ok as unknown as typeof fetch)).toMatchObject({
      issues: [issue('1')],
    });
    expect(ok.mock.calls[0][0]).toBe(`${MAGAZINES_URL}/catalog`);
    expect(MAGAZINES_URL).toBe('http://127.0.0.1:47380/services/bt-magazines');

    const missing = vi.fn(async () => new Response('No such service', { status: 404 }));
    expect(await fetchMagazineCatalog(missing as unknown as typeof fetch)).toBeNull();
    const down = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await fetchMagazineCatalog(down as unknown as typeof fetch)).toBeNull();
  });

  it('marks new issues seen with a POST', async () => {
    const post = vi.fn(async () => new Response('{"ok":true}'));
    expect(await markMagazinesSeen(['1', '2'], post as unknown as typeof fetch)).toBe(true);
    const [url, init] = post.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${MAGAZINES_URL}/seen`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ ids: ['1', '2'] });
    await markMagazinesSeen(undefined, post as unknown as typeof fetch);
    const second = post.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(String(second[1].body))).toEqual({});
  });
});

describe('Open in BrickBudget', () => {
  it("takes BrickBudget's address from the setting, https or this PC only", () => {
    expect(brickBudgetBase('https://budget.example/')).toBe('https://budget.example');
    expect(brickBudgetBase(' https://budget.example/app/ ')).toBe('https://budget.example/app');
    expect(brickBudgetBase('http://localhost:5173')).toBe('http://localhost:5173');
    expect(brickBudgetBase('http://budget.example')).toBeNull();
    expect(brickBudgetBase('javascript:alert(1)')).toBeNull();
    expect(brickBudgetBase('https://budget.example/?x=1')).toBeNull();
    expect(brickBudgetBase('')).toBeNull();
    expect(brickBudgetBase(undefined)).toBeNull();
  });

  it('links an issue, or all the magazines, and nothing without an address', () => {
    expect(brickBudgetLink('6112', 'https://budget.example')).toBe(
      'https://budget.example/?magazine=6112'
    );
    expect(brickBudgetLink('all', 'https://budget.example')).toBe(
      'https://budget.example/?magazine=all'
    );
    expect(brickBudgetLink('6112', null)).toBeNull();
  });
});

describe('the view', () => {
  const issues = [
    issue('1', { releaseDate: '2026-11-01', copies: 2 }),
    issue('2', { releaseDate: '2026-12-05', sectionKey: 'starwars', wanted: true }),
    issue('3', {
      releaseDate: null,
      issueYear: 2025,
      sectionKey: 'starwars',
      copies: 1,
      wanted: true,
    }),
    issue('4', { releaseDate: '2026-12-10', status: 'upcoming', sectionKey: 'dreamzzz' }),
  ];

  it('puts the newest first and counts every chip', () => {
    const v = magazineView(issues, ['4'], 'all');
    expect(v.cards.map((c) => c.issue.id)).toEqual(['4', '2', '1', '3']);
    expect(v.counts).toMatchObject({
      all: 4,
      new: 1,
      wanted: 1,
      bought: 2,
      starwars: 2,
      batman: 1,
      dreamzzz: 1,
      marvel: 0,
    });
    expect(v).toMatchObject({ wanted: 1, boughtIssues: 2, boughtCopies: 3, total: 4 });
    expect(v.cards[0].isNew).toBe(true);
  });

  it('filters by a series, new, wanted and bought; a bought issue is not wanted', () => {
    const ids = (f: string) => magazineView(issues, ['4'], f).cards.map((c) => c.issue.id);
    expect(ids('starwars')).toEqual(['2', '3']);
    expect(ids('new')).toEqual(['4']);
    expect(ids('wanted')).toEqual(['2']);
    expect(ids('bought')).toEqual(['1', '3']);
    expect(ids('nonsense')).toHaveLength(4);
  });

  it('shows the price in the display currency, from euros', () => {
    const rates = { EUR: 1, HUF: 395, USD: 1.05 };
    expect(magazinePrice({ priceEur: 6.99 }, 'HUF', rates)).toBe('2,761 HUF');
    expect(magazinePrice({ priceEur: 6.99 }, 'EUR', rates)).toBe('€6.99');
    expect(magazinePrice({ priceEur: 10 }, 'USD', rates)).toBe('$10.50');
    expect(magazinePrice({ priceEur: 6.99 }, 'HUF', null)).toBe('€6.99');
    expect(magazinePrice({ priceEur: null }, 'HUF', rates)).toBeNull();
  });

  it('names an issue and when the list was read', () => {
    expect(issueName(issue('1'))).toBe('LEGO Batman 47/2026');
    expect(issueName(issue('1', { issueNumber: null }))).toBe('LEGO Batman 1');
    const now = new Date(2026, 11, 12, 15, 0);
    expect(readLine(new Date(2026, 11, 12, 4, 10).toISOString(), now)).toBe('read today 04:10');
    expect(readLine(new Date(2026, 11, 10, 4, 10).toISOString(), now)).toMatch(/^read .*04:10$/);
    expect(readLine(null, now)).toBe('not read yet');
  });
});
