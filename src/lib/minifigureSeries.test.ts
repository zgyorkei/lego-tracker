import { describe, expect, it } from 'vitest';
import { DEMO_SETS } from '../demoData';
import {
  FIGURE_CHECKS_KEY,
  FIGURE_CHECK_MS,
  FIGURE_RETRY_MS,
  checkSeriesFigures,
  fetchSetFigures,
  figureCheckDue,
  isMinifigureSeries,
  wantsFigures,
} from './minifigureSeries';

const set = (setNumber: string, name: string) => ({ setNumber, name });

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    checks: () => JSON.parse(data.get(FIGURE_CHECKS_KEY) ?? '{}') as Record<string, number>,
  };
}

function fakeFetch(answer: () => Response) {
  const urls: string[] = [];
  const impl = (async (url: string) => {
    urls.push(url);
    return answer();
  }) as unknown as typeof fetch;
  return { impl, urls };
}

const figures = [
  { id: '71052-1', name: 'Robot T. rex', image: null },
  { id: '71052-2', name: 'Marine Biologist', image: null },
];
const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200 });

describe('isMinifigureSeries', () => {
  it("knows the planned 71054 and 71055 under LEGO's own names", () => {
    expect(isMinifigureSeries(set('71054', 'Series 30'))).toBe(true);
    expect(isMinifigureSeries(set('71055', 'F1 Collectible Race Cars Series 2'))).toBe(true);
  });

  it('knows a series by its number whatever it is called, with or without -1', () => {
    expect(isMinifigureSeries(set('71054', 'Lego Set 71054'))).toBe(true);
    expect(isMinifigureSeries(set('71055-1', ''))).toBe(true);
    expect(isMinifigureSeries(set('71053', 'Shrek'))).toBe(true);
    expect(isMinifigureSeries(set('8683', 'Minifigures'))).toBe(true);
  });

  it('knows one by its name, also the name a lookup just returned', () => {
    expect(isMinifigureSeries(set('99001', 'LEGO Minifigures - Series 31'))).toBe(true);
    expect(isMinifigureSeries(set('99002', 'Collectible Race Cars'))).toBe(true);
    expect(isMinifigureSeries(set('99003', 'Lego Set 99003'), 'Animals Series 28')).toBe(true);
  });

  it('leaves out regular sets, also the big ones numbered among the series', () => {
    expect(isMinifigureSeries(set('75419', 'Death Star'))).toBe(false);
    expect(isMinifigureSeries(set('71040', 'The Disney Castle'))).toBe(false);
    expect(isMinifigureSeries(set('71043', 'Hogwarts Castle'))).toBe(false);
  });

  it('agrees with the demo: its series set has a checklist, the others do not', () => {
    for (const s of DEMO_SETS) {
      expect(isMinifigureSeries(s)).toBe(!!s.minifigures?.length);
    }
  });

  it('keeps asking a details refresh for longer numbers, as before', () => {
    expect(wantsFigures(set('5008123', 'Minifigure pack'))).toBe(true);
    expect(wantsFigures(set('633412', 'Promotional'))).toBe(true);
    expect(wantsFigures(set('75419', 'Death Star'))).toBe(false);
  });
});

describe('fetchSetFigures', () => {
  it('asks for the base number, with auto=1 for the automatic check', async () => {
    const f = fakeFetch(ok({ figures }));
    expect(await fetchSetFigures('71052-1', { fetchImpl: f.impl })).toEqual(figures);
    expect(await fetchSetFigures('71052', { auto: true, fetchImpl: f.impl })).toEqual(figures);
    expect(f.urls).toEqual(['/api/minifigures/71052', '/api/minifigures/71052?auto=1']);
  });

  it('gives null for a failed request and [] for an answer without figures', async () => {
    const failed = fakeFetch(() => new Response('{}', { status: 500 }));
    expect(await fetchSetFigures('71054', { fetchImpl: failed.impl })).toBeNull();
    expect(await fetchSetFigures('71054', { fetchImpl: fakeFetch(ok({})).impl })).toEqual([]);
  });

  it('keeps only the well-formed entries, and gives [] when figures is not a list', async () => {
    const mixed = { figures: [{ id: 1 }, { id: 'a', name: 'A', image: null }] };
    expect(await fetchSetFigures('71054', { fetchImpl: fakeFetch(ok(mixed)).impl })).toEqual([
      { id: 'a', name: 'A', image: null },
    ]);
    expect(
      await fetchSetFigures('71054', { fetchImpl: fakeFetch(ok({ figures: 'x' })).impl })
    ).toEqual([]);
  });
});

describe('the automatic check of a series card', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  // The demo's series set as it would be under LEGO's own name, before Brickset listed its figures.
  const demoSeries = DEMO_SETS.find((s) => s.minifigures?.length)!;
  const bare = { ...demoSeries, name: 'Dungeons & Dragons', minifigures: undefined };

  it('is due for a series without figures, never for one with them or for a regular set', () => {
    expect(figureCheckDue(bare, {}, now)).toBe(true);
    expect(figureCheckDue(demoSeries, {}, now)).toBe(false);
    expect(figureCheckDue({ ...set('75419', 'Death Star') }, {}, now)).toBe(false);
    expect(figureCheckDue(bare, { '71047': now + 1 }, now)).toBe(false);
    expect(figureCheckDue(bare, { '71047': now }, now)).toBe(true);
  });

  it('brings the figures of a series added before Brickset listed them', async () => {
    const storage = memoryStorage();
    const f = fakeFetch(ok({ figures }));
    const found = await checkSeriesFigures(set('71052', 'Series 29'), {
      storage,
      now: () => now,
      fetchImpl: f.impl,
    });
    expect(found).toEqual(figures);
    expect(f.urls).toEqual(['/api/minifigures/71052?auto=1']);
    expect(storage.checks()).toEqual({ '71052': now + FIGURE_CHECK_MS });
  });

  it('asks a series with no figures yet once a day, and an hour after a failure', async () => {
    const storage = memoryStorage();
    const empty = fakeFetch(ok({ figures: [] }));
    const deps = (t: number, impl: typeof fetch) => ({ storage, now: () => t, fetchImpl: impl });
    const s30 = set('71054', 'Series 30');

    expect(await checkSeriesFigures(s30, deps(now, empty.impl))).toBeNull();
    expect(await checkSeriesFigures(s30, deps(now + FIGURE_CHECK_MS - 1, empty.impl))).toBeNull();
    expect(empty.urls).toHaveLength(1);
    await checkSeriesFigures(s30, deps(now + FIGURE_CHECK_MS, empty.impl));
    expect(empty.urls).toHaveLength(2);

    const failed = fakeFetch(() => new Response('{}', { status: 503 }));
    const f1 = set('71055', 'F1 Collectible Race Cars Series 2');
    expect(await checkSeriesFigures(f1, deps(now, failed.impl))).toBeNull();
    expect(storage.checks()['71055']).toBe(now + FIGURE_RETRY_MS);
    await checkSeriesFigures(f1, deps(now + FIGURE_RETRY_MS, failed.impl));
    expect(failed.urls).toHaveLength(2);
  });

  it('asks one set at a time, so a page of series cards stays within the rate limit', async () => {
    const storage = memoryStorage();
    let running = 0;
    let most = 0;
    const impl = (async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running -= 1;
      return new Response(JSON.stringify({ figures: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    await Promise.all(
      ['71045', '71046', '71048', '71049'].map((n) =>
        checkSeriesFigures(set(n, 'Series'), { storage, now: () => now, fetchImpl: impl })
      )
    );
    expect(most).toBe(1);
    expect(Object.keys(storage.checks()).sort()).toEqual(['71045', '71046', '71048', '71049']);
  });

  it('asks a set only once when two of its cards show at the same time', async () => {
    const storage = memoryStorage();
    const f = fakeFetch(ok({ figures: [] }));
    const deps = { storage, now: () => now, fetchImpl: f.impl };
    await Promise.all([
      checkSeriesFigures(set('71054', 'Series 30'), deps),
      checkSeriesFigures(set('71054', 'Series 30'), deps),
    ]);
    expect(f.urls).toHaveLength(1);
  });

  it('survives a storage that refuses to be read or written', async () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    const found = await checkSeriesFigures(set('71052', 'Series 29'), {
      storage: broken,
      now: () => now,
      fetchImpl: fakeFetch(ok({ figures })).impl,
    });
    expect(found).toEqual(figures);
  });
});
