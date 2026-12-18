import { describe, expect, it, vi } from 'vitest';
import {
  availabilityLabel,
  brickBudgetBase,
  brickBudgetLink,
  cloudNewIds,
  coverUrl,
  fetchMagazineCatalog,
  firstSeenLine,
  issueName,
  issueNumberLine,
  issueNumberText,
  keptInLine,
  loadIds,
  magazineNames,
  magazineNotice,
  magazinePrice,
  magazineShelves,
  MAGAZINES_URL,
  markMagazinesNotified,
  markMagazinesSeen,
  NEW_FOR_MS,
  priceLine,
  readCatalog,
  readCloudIssues,
  readIssue,
  readLine,
  saveIds,
  sectionOf,
  shelfCountLine,
  shelfCountParts,
  spineLabel,
  spineState,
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
    expect(readIssue(served('6112', { bought: { copies: -3 } }))?.copies).toBe(1);
    expect(readIssue(served('6112', { bought: { at: 'b' } }))?.copies).toBe(1);
    expect(readIssue(served('6112', { id: '../x' }))).toBeNull();
    expect(readIssue(served('6112', { title: '' }))).toBeNull();
    expect(readIssue(null)).toBeNull();
    expect(readIssue(served('6112', { status: 'gone' }))?.status).toBe('available');
  });

  it('reads GET /catalog, keeping its new issues and the ones still to notify', () => {
    const raw = {
      issues: [served('1'), { id: 'bad' }],
      lastSuccessAt: '2026-12-12T03:10:00.000Z',
      unseen: ['1', 7],
      toNotify: ['1', '../2'],
      sections: {},
    };
    expect(readCatalog(raw)).toEqual({
      issues: [issue('1')],
      lastSuccessAt: '2026-12-12T03:10:00.000Z',
      unseen: ['1'],
      toNotify: ['1'],
    });
    expect(readCatalog({ issues: [] })).toEqual({
      issues: [],
      lastSuccessAt: null,
      unseen: [],
      toNotify: [],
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

  it('marks new issues seen, and notified, with a POST', async () => {
    const post = vi.fn(async () => new Response('{"ok":true}'));
    expect(await markMagazinesSeen(['1', '2'], post as unknown as typeof fetch)).toBe(true);
    const [url, init] = post.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${MAGAZINES_URL}/seen`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ ids: ['1', '2'] });
    await markMagazinesSeen(undefined, post as unknown as typeof fetch);
    const second = post.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(String(second[1].body))).toEqual({});

    expect(await markMagazinesNotified(['3'], post as unknown as typeof fetch)).toBe(true);
    const third = post.mock.calls[2] as unknown as [string, RequestInit];
    expect(third[0]).toBe(`${MAGAZINES_URL}/notified`);
    expect(JSON.parse(String(third[1].body))).toEqual({ ids: ['3'] });

    const down = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await markMagazinesNotified(['3'], down as unknown as typeof fetch)).toBe(false);
  });

  it("loads a cover from this PC's service only", () => {
    expect(coverUrl('6112')).toBe(`${MAGAZINES_URL}/image/6112/0`);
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
    expect(brickBudgetBase('https://user:pw@budget.example')).toBeNull();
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

describe('the shelves', () => {
  const issues = [
    issue('1', { releaseDate: '2026-11-01', copies: 2, issueNumber: 45 }),
    issue('2', { releaseDate: '2026-12-05', sectionKey: 'starwars', wanted: true }),
    issue('3', {
      releaseDate: null,
      issueYear: 2025,
      sectionKey: 'starwars',
      copies: 1,
      wanted: true,
    }),
    issue('4', { releaseDate: '2026-12-10', status: 'upcoming', sectionKey: 'dreamzzz' }),
    issue('5', { releaseDate: '2026-12-02', issueNumber: 46 }),
    issue('6', { sectionKey: 'ninjago' }),
  ];

  it("puts one shelf per series in bt-magazines' order, an unknown series last", () => {
    const shelves = magazineShelves(issues, ['4']);
    expect(shelves.map((s) => s.title)).toEqual([
      'LEGO Batman',
      'LEGO Star Wars',
      'LEGO DREAMZzz',
      'Other magazines',
    ]);
    expect(shelves.map((s) => s.section.key)).toEqual(['batman', 'starwars', 'dreamzzz', '']);
  });

  it('puts the newest issue of a shelf first', () => {
    const [batman, starwars] = magazineShelves(issues, []);
    expect(batman.issues.map((i) => i.id)).toEqual(['5', '1']);
    expect(starwars.issues.map((i) => i.id)).toEqual(['2', '3']);
  });

  it("counts a shelf's bought, wanted and new issues; a bought issue is not wanted", () => {
    const [batman, starwars, dreamzzz] = magazineShelves(issues, ['4']);
    expect(batman).toMatchObject({ bought: 1, copies: 2, wanted: 0, fresh: 0 });
    expect(starwars).toMatchObject({ bought: 1, copies: 1, wanted: 1, fresh: 0 });
    expect(dreamzzz).toMatchObject({ bought: 0, wanted: 0, fresh: 1 });
    expect(shelfCountParts(batman)).toEqual(['2 issues', '1 bought (2 copies)']);
    expect(shelfCountLine(starwars)).toBe('2 issues, 1 bought, 1 wanted');
    expect(shelfCountParts(dreamzzz)).toEqual(['1 issue', '1 new']);
    const [, , , other] = magazineShelves(issues, []);
    expect(shelfCountParts(other)).toEqual(['1 issue', '0 bought']);
  });

  it('has no shelf without issues', () => {
    expect(magazineShelves([], [])).toEqual([]);
  });

  it('colours a spine bought, wanted or neither, and labels it upright', () => {
    expect(spineState({ copies: 1, wanted: true })).toBe('got');
    expect(spineState({ copies: 0, wanted: true })).toBe('want');
    expect(spineState({ copies: 0, wanted: false })).toBe('none');
    expect(spineLabel({ sectionKey: 'starwars', issueYear: 2026 })).toEqual({
      name: 'Star Wars',
      year: 2026,
    });
    expect(spineLabel({ sectionKey: 'jurassic', issueYear: null })).toEqual({
      name: 'Jurassic',
      year: null,
    });
    expect(sectionOf('nope').label).toBe('Other magazines');
  });
});

describe('the detail panel', () => {
  it("names the issue's number and series", () => {
    expect(issueNumberText(issue('1', { issueNumber: 33 }))).toBe('33/2026');
    expect(issueNumberText(issue('1', { issueYear: null }))).toBeNull();
    expect(issueNumberLine(issue('1', { sectionKey: 'starwars', issueNumber: 33 }))).toBe(
      '33/2026 - Star Wars'
    );
    expect(issueNumberLine(issue('1', { issueNumber: null }))).toBe('Batman');
    expect(availabilityLabel('available')).toBe('In stock');
    expect(availabilityLabel('upcoming')).toBe('Coming soon');
    expect(availabilityLabel('unavailable')).toBe('Sold out');
  });

  it('says where BrickBudget keeps the issue', () => {
    expect(keptInLine({ copies: 2, wanted: false })).toBe('BrickBudget, as bought (2 copies)');
    expect(keptInLine({ copies: 1, wanted: true })).toBe('BrickBudget, as bought');
    expect(keptInLine({ copies: 0, wanted: true })).toBe("BrickBudget's wishlist");
    expect(keptInLine({ copies: 0, wanted: false })).toBe("Not on BrickBudget's lists");
  });

  it('says when the issue was first seen', () => {
    expect(firstSeenLine('2026-12-09T12:00:00.000Z')).toBe('Dec 9, 2026');
    expect(firstSeenLine('')).toBeNull();
    expect(firstSeenLine('soon')).toBeNull();
  });

  it('shows the price in the display currency, with the shop euros beside it', () => {
    const rates = { EUR: 1, HUF: 395, USD: 1.05 };
    expect(magazinePrice({ priceEur: 6.99 }, 'HUF', rates)).toBe('2,761 HUF');
    expect(magazinePrice({ priceEur: 6.99 }, 'EUR', rates)).toBe('€6.99');
    expect(magazinePrice({ priceEur: 10 }, 'USD', rates)).toBe('$10.50');
    expect(magazinePrice({ priceEur: 6.99 }, 'HUF', null)).toBe('€6.99');
    expect(magazinePrice({ priceEur: null }, 'HUF', rates)).toBeNull();
    expect(priceLine({ priceEur: 6.99 }, 'HUF', rates)).toBe('2,761 HUF (€6.99)');
    expect(priceLine({ priceEur: 6.99 }, 'EUR', rates)).toBe('€6.99');
    expect(priceLine({ priceEur: null }, 'HUF', rates)).toBeNull();
  });
});

describe('the words for new issues', () => {
  it('names an issue and when the list was read', () => {
    expect(issueName(issue('1'))).toBe('LEGO Batman 47/2026');
    expect(issueName(issue('1', { issueNumber: null }))).toBe('LEGO Batman 1');
    const now = new Date(2026, 11, 12, 15, 0);
    expect(readLine(new Date(2026, 11, 12, 4, 10).toISOString(), now)).toBe('read today 04:10');
    expect(readLine(new Date(2026, 11, 10, 4, 10).toISOString(), now)).toMatch(/^read .*04:10$/);
    expect(readLine(null, now)).toBe('not read yet');
  });

  it('names a few new magazines, on the bell and in a system notification', () => {
    expect(magazineNames(['A'])).toBe('A');
    expect(magazineNames(['A', 'B'])).toBe('A and B');
    expect(magazineNames(['A', 'B', 'C', 'D'])).toBe('A, B and 2 more');
    expect(magazineNotice(['LEGO Batman 47/2026'])).toEqual({
      title: 'A new LEGO magazine',
      body: 'LEGO Batman 47/2026',
    });
    expect(magazineNotice(['A', 'B', 'C'])).toEqual({
      title: '3 new LEGO magazines',
      body: 'A, B and 1 more',
    });
  });
});

describe("BrickBudget's synced copy", () => {
  it('reads the magazines documents, the document id being the issue id', () => {
    const docs = [
      { id: '6112', data: { ...served('0'), wanted: { on: true, at: 'a' } } },
      { id: 'bad id', data: served('1') },
      { id: '6113', data: null },
    ];
    expect(readCloudIssues(docs)).toEqual([
      issue('6112', { title: 'LEGO Batman 0', wanted: true }),
    ]);
  });

  it('marks the new-issue list new for a week', () => {
    const at = '2026-12-10T04:00:00.000Z';
    const now = new Date(Date.parse(at) + NEW_FOR_MS - 1);
    expect(cloudNewIds({ ids: ['1', 2, '../x', '3'], at }, now)).toEqual(['1', '3']);
    expect(cloudNewIds({ ids: ['1'], at }, new Date(Date.parse(at) + NEW_FOR_MS + 1))).toEqual([]);
    expect(cloudNewIds({ ids: ['1'] }, now)).toEqual([]);
    expect(cloudNewIds({ ids: ['1'], at: 'soon' }, now)).toEqual([]);
    expect(cloudNewIds(null, now)).toEqual([]);
  });

  it("keeps this device's marks, deduped and only issue ids", () => {
    const kept = new Map<string, string>();
    const storage = {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
    };
    saveIds(storage, 'k', ['1', '2', '1']);
    expect(kept.get('k')).toBe('["1","2"]');
    expect(loadIds(storage, 'k')).toEqual(['1', '2']);
    kept.set('k', '["3", 4, "../x"]');
    expect(loadIds(storage, 'k')).toEqual(['3']);
    kept.set('k', 'not json');
    expect(loadIds(storage, 'k')).toEqual([]);
    expect(loadIds(null, 'k')).toEqual([]);
    const full = {
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(() => saveIds(full, 'k', ['1'])).not.toThrow();
  });
});
