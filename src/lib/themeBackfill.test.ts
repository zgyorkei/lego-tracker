import { describe, expect, it, vi } from 'vitest';
import type { LegoSet } from '../types';
import {
  BACKFILL_BATCH,
  BACKFILL_GAP_MS,
  IDLE_BACKFILL,
  RETRY_ERROR_MS,
  RETRY_NONE_MS,
  SAVE_WAIT_MS,
  THEME_TRIED_KEY,
  THEME_TRIED_OLD_KEYS,
  backfillLine,
  backfillProblemText,
  countThemeBackfill,
  pickThemeBackfill,
  pruneTried,
  readTheme,
  retryDue,
  runBackfillBatch,
  sanitizeTried,
  saveProblem,
  withoutErrors,
  type BackfillDeps,
  type BackfillStatus,
  type ThemeRead,
  type TriedMap,
} from './themeBackfill';

const NOW = Date.parse('2026-12-29T10:00:00Z');

const mk = (id: string, extra: Partial<LegoSet> = {}): LegoSet =>
  ({
    id,
    setNumber: id.replace(/^s/, ''),
    name: `Set ${id}`,
    status: 'planned',
    hasFetchedLegoInfo: true,
    ...extra,
  }) as LegoSet;

describe('which sets the backfill reads', () => {
  it('takes planned and purchased sets that have no theme', () => {
    const sets = [
      mk('s1'),
      mk('s2', { status: 'ordered' }),
      mk('s3', { theme: '' }),
      mk('s4', { theme: '  ' }),
    ];
    expect(pickThemeBackfill(sets, {}, NOW).map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4']);
  });

  it('never takes a set that has a theme, a hand-picked one included, whatever its spelling', () => {
    const sets = [mk('s1', { theme: 'My shelf' }), mk('s2', { theme: 'star wars' }), mk('s3')];
    expect(pickThemeBackfill(sets, {}, NOW).map((s) => s.id)).toEqual(['s3']);
  });

  it("leaves a set whose details were not read yet to the card's own lookup, which takes the theme with them", () => {
    const sets = [
      mk('s1', { hasFetchedLegoInfo: false }),
      mk('s2', { hasFetchedLegoInfo: undefined }),
    ];
    expect(pickThemeBackfill(sets, {}, NOW).map((s) => s.id)).toEqual(['s2']);
  });

  it('takes a set whose details were marked read although the lookup failed (no theme, no price)', () => {
    expect(pickThemeBackfill([mk('s1', { legoPriceHuf: 0 })], {}, NOW)).toHaveLength(1);
  });

  it('takes at most one batch, in the list order', () => {
    const sets = Array.from({ length: 20 }, (_, i) => mk(`s${i + 1}`));
    const picked = pickThemeBackfill(sets, {}, NOW);
    expect(picked).toHaveLength(BACKFILL_BATCH);
    expect(picked.map((s) => s.id)).toEqual(sets.slice(0, BACKFILL_BATCH).map((s) => s.id));
    expect(countThemeBackfill(sets, {}, NOW)).toBe(20);
  });

  it('leaves a set tried lately alone: a week after "none found", an hour after a failure', () => {
    const tried: TriedMap = {
      s1: { at: NOW - RETRY_NONE_MS + 1000, outcome: 'none' },
      s2: { at: NOW - RETRY_ERROR_MS + 1000, outcome: 'error' },
      s3: { at: NOW - RETRY_NONE_MS, outcome: 'none' },
      s4: { at: NOW - RETRY_ERROR_MS, outcome: 'error' },
    };
    const sets = [mk('s1'), mk('s2'), mk('s3'), mk('s4'), mk('s5')];
    expect(pickThemeBackfill(sets, tried, NOW).map((s) => s.id)).toEqual(['s3', 's4', 's5']);
    expect(retryDue({ at: NOW + 5000, outcome: 'none' }, NOW)).toBe(true);
    expect(retryDue(undefined, NOW)).toBe(true);
  });

  it('skips a set with no usable number', () => {
    expect(pickThemeBackfill([mk('s1', { setNumber: '' })], {}, NOW)).toEqual([]);
  });
});

describe('the record of what was tried', () => {
  it('keeps only valid entries of what the device stored', () => {
    expect(
      sanitizeTried({
        a: { at: 5, outcome: 'none' },
        b: { at: 'x', outcome: 'none' },
        c: { at: 5, outcome: 'found' },
        d: null,
        e: { at: Number.NaN, outcome: 'error' },
      })
    ).toEqual({ a: { at: 5, outcome: 'none' } });
    expect(sanitizeTried(null)).toEqual({});
    expect(sanitizeTried([1, 2])).toEqual({});
    expect(sanitizeTried('x')).toEqual({});
  });

  it('forgets the sets that are gone or have a theme now', () => {
    const tried: TriedMap = {
      s1: { at: 1, outcome: 'none' },
      s2: { at: 1, outcome: 'none' },
      gone: { at: 1, outcome: 'error' },
    };
    expect(pruneTried(tried, [mk('s1'), mk('s2', { theme: 'Icons' })])).toEqual({
      s1: { at: 1, outcome: 'none' },
    });
  });
});

describe('one theme-only read', () => {
  const answer = (status: number, body?: unknown) =>
    vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }));

  it('asks the lookup route for the theme of the base number alone', async () => {
    const f = answer(200, { theme: 'Star Wars' });
    expect(await readTheme('75192-2', f)).toEqual({ kind: 'found', theme: 'Star Wars' });
    expect(f).toHaveBeenCalledWith('/api/lego/75192?themeOnly=true');
  });

  it('takes a 404, or an answer with no theme, for "no source names one"', async () => {
    expect(await readTheme('1', answer(404, { error: 'x' }))).toEqual({ kind: 'none' });
    expect(await readTheme('1', answer(200, {}))).toEqual({ kind: 'none' });
    expect(await readTheme('1', answer(200, { theme: '  ' }))).toEqual({ kind: 'none' });
    expect(await readTheme('1', answer(200, { theme: 7 }))).toEqual({ kind: 'none' });
  });

  it('takes a throttle, a server error and a network failure for an error, each with its reason', async () => {
    expect(await readTheme('1', answer(429, {}))).toEqual({ kind: 'error', reason: 'throttled' });
    expect(await readTheme('1', answer(500, {}))).toEqual({ kind: 'error', reason: 'server' });
    // 502 is the theme-only route's answer for a read it could not make (LT.THEME-AUTO.FIX2).
    expect(await readTheme('1', answer(502, { error: 'x' }))).toEqual({
      kind: 'error',
      reason: 'server',
    });
    expect(await readTheme('1', answer(503, {}))).toEqual({ kind: 'error', reason: 'server' });
    expect(
      await readTheme(
        '1',
        vi.fn(async () => Promise.reject(new Error('offline')))
      )
    ).toEqual({ kind: 'error', reason: 'offline' });
  });
});

describe('the record key', () => {
  it('is v2, so a record written before LT.THEME-AUTO.FIX2 (week-long "none" for throttled reads) is not read', () => {
    expect(THEME_TRIED_KEY).toBe('bt.theme.tried.v2');
    expect(THEME_TRIED_OLD_KEYS).toContain('bt.theme.tried.v1');
    expect(THEME_TRIED_OLD_KEYS).not.toContain(THEME_TRIED_KEY);
  });

  it('"Read themes now" drops the failed reads and keeps the "none found" ones', () => {
    const tried: TriedMap = {
      a: { at: 1, outcome: 'error' },
      b: { at: 2, outcome: 'none' },
    };
    expect(withoutErrors(tried)).toEqual({ b: { at: 2, outcome: 'none' } });
    // The stored record is not changed.
    expect(tried.a).toBeDefined();
    // So a set whose read failed a minute ago is due again, one with "none" is not.
    const sets = [mk('a'), mk('b')];
    expect(pickThemeBackfill(sets, tried, 3).map((s) => s.id)).toEqual([]);
    expect(pickThemeBackfill(sets, withoutErrors(tried), 3).map((s) => s.id)).toEqual(['a']);
  });
});

describe('a batch', () => {
  /** A batch over `sets` with fakes: reads answered from `answers`, writes kept, waits recorded. */
  const setup = (
    sets: LegoSet[],
    answers: Record<string, ThemeRead>,
    over: Partial<BackfillDeps> = {}
  ) => {
    const live = new Map(sets.map((s) => [s.id, s]));
    const saved: Array<[string, unknown]> = [];
    const waits: number[] = [];
    const reads: string[] = [];
    const deps: BackfillDeps = {
      sets,
      getSet: (id) => live.get(id),
      tried: {},
      now: () => NOW,
      read: vi.fn(async (n: string) => {
        reads.push(n);
        return answers[n] ?? { kind: 'none' };
      }),
      save: vi.fn(async (id: string, update) => {
        saved.push([id, update]);
        live.set(id, { ...live.get(id)!, ...update });
      }),
      wait: vi.fn(async (ms: number) => {
        waits.push(ms);
      }),
      waitForSave: () => new Promise<void>(() => {}),
      cancelled: () => false,
      ...over,
    };
    return { deps, live, saved, waits, reads };
  };

  it('files each set under the theme it was read for, one write of the theme alone', async () => {
    const t = setup([mk('s1'), mk('s2')], {
      '1': { kind: 'found', theme: 'Star Wars' },
      '2': { kind: 'found', theme: 'Marvel Super Heroes' },
    });
    const result = await runBackfillBatch(t.deps);
    expect(result).toMatchObject({ filled: 2, stopped: 'done' });
    expect(t.saved).toEqual([
      ['s1', { theme: 'Star Wars' }],
      ['s2', { theme: 'Marvel' }],
    ]);
  });

  it('puts the gap between two reads, not before the first', async () => {
    const t = setup([mk('s1'), mk('s2'), mk('s3')], {});
    await runBackfillBatch(t.deps);
    expect(t.waits).toEqual([BACKFILL_GAP_MS, BACKFILL_GAP_MS]);
  });

  it('reads at most one batch of the sets, the others wait for the next', async () => {
    const sets = Array.from({ length: 20 }, (_, i) => mk(`s${i + 1}`));
    const t = setup(sets, {});
    await runBackfillBatch(t.deps);
    expect(t.reads).toHaveLength(BACKFILL_BATCH);
  });

  it('never overwrites a theme the user picked while the read was on the way', async () => {
    const t = setup([mk('s1'), mk('s2')], {
      '1': { kind: 'found', theme: 'Star Wars' },
      '2': { kind: 'found', theme: 'Star Wars' },
    });
    const read = t.deps.read;
    t.deps.read = async (n) => {
      if (n === '1') t.live.set('s1', { ...t.live.get('s1')!, theme: 'My shelf' });
      return read(n);
    };
    const result = await runBackfillBatch(t.deps);
    expect(t.saved).toEqual([['s2', { theme: 'Star Wars' }]]);
    expect(t.live.get('s1')?.theme).toBe('My shelf');
    expect(result.filled).toBe(1);
  });

  it('skips a set deleted while its read was on the way', async () => {
    const t = setup([mk('s1')], { '1': { kind: 'found', theme: 'Icons' } });
    t.deps.getSet = () => undefined;
    const result = await runBackfillBatch(t.deps);
    expect(t.saved).toEqual([]);
    expect(result).toMatchObject({ filled: 0, stopped: 'done' });
  });

  it('remembers a set no source names a theme for, and goes on', async () => {
    const t = setup([mk('s1'), mk('s2')], {
      '1': { kind: 'none' },
      '2': { kind: 'found', theme: 'Ideas' },
    });
    const result = await runBackfillBatch(t.deps);
    expect(result.tried).toEqual({ s1: { at: NOW, outcome: 'none' } });
    expect(result.filled).toBe(1);
    // Asked again only after a week.
    expect(pickThemeBackfill([mk('s1')], result.tried, NOW + 1000)).toEqual([]);
    expect(pickThemeBackfill([mk('s1')], result.tried, NOW + RETRY_NONE_MS)).toHaveLength(1);
  });

  it('stops at the first failed read (the next would meet the same wall) and remembers it for an hour', async () => {
    const t = setup([mk('s1'), mk('s2'), mk('s3')], {
      '1': { kind: 'found', theme: 'Icons' },
      '2': { kind: 'error', reason: 'throttled' },
    });
    const result = await runBackfillBatch(t.deps);
    expect(result.stopped).toBe('halted');
    // The reason travels with the stop, for the line the page shows.
    expect(result.problem).toBe('throttled');
    expect(t.reads).toEqual(['1', '2']);
    expect(result.tried).toEqual({ s2: { at: NOW, outcome: 'error' } });
    expect(result.filled).toBe(1);
  });

  it('names a refusal by the rules apart from another failed write', async () => {
    const run = (error: unknown) =>
      runBackfillBatch(
        setup(
          [mk('s1')],
          { '1': { kind: 'found', theme: 'Icons' } },
          {
            save: vi.fn(async () => {
              throw error;
            }),
          }
        ).deps
      );
    expect((await run(Object.assign(new Error('x'), { code: 'permission-denied' }))).problem).toBe(
      'refused'
    );
    expect((await run(new Error('boom'))).problem).toBe('save-failed');
    expect(saveProblem({ code: 'unavailable' })).toBe('save-failed');
    expect(saveProblem(null)).toBe('save-failed');
  });

  it('stops at a refused write, and at one the server does not confirm in time', async () => {
    const refused = setup(
      [mk('s1'), mk('s2')],
      { '1': { kind: 'found', theme: 'Icons' } },
      {
        save: vi.fn(async () => {
          throw new Error('permission-denied');
        }),
      }
    );
    expect(await runBackfillBatch(refused.deps)).toMatchObject({ filled: 0, stopped: 'halted' });
    expect(refused.reads).toEqual(['1']);

    const hung = setup(
      [mk('s1'), mk('s2')],
      { '1': { kind: 'found', theme: 'Icons' } },
      {
        save: vi.fn(() => new Promise<void>(() => {})),
        waitForSave: async (ms) => {
          expect(ms).toBe(SAVE_WAIT_MS);
        },
      }
    );
    const result = await runBackfillBatch(hung.deps);
    // Offline or out of quota: the write is kept by Firestore's copy, the batch goes no further,
    // and the set is not asked again (its theme shows from the device's copy).
    expect(result).toMatchObject({
      filled: 1,
      stopped: 'halted',
      problem: 'unconfirmed',
      tried: {},
    });
    expect(hung.reads).toEqual(['1']);
  });

  it('stops when cancelled, before the next read', async () => {
    let calls = 0;
    const t = setup(
      [mk('s1'), mk('s2')],
      { '1': { kind: 'found', theme: 'Icons' } },
      {
        cancelled: () => ++calls > 2,
      }
    );
    const result = await runBackfillBatch(t.deps);
    expect(result.stopped).toBe('cancelled');
    expect(t.reads).toEqual(['1']);
  });

  it('reports each set as it goes, so the record is stored even if the page closes mid-batch', async () => {
    const onTried = vi.fn();
    const t = setup(
      [mk('s1'), mk('s2')],
      { '1': { kind: 'none' }, '2': { kind: 'none' } },
      { onTried }
    );
    await runBackfillBatch(t.deps);
    expect(onTried).toHaveBeenCalledTimes(2);
    expect(Object.keys(onTried.mock.calls[0][0])).toEqual(['s1']);
  });

  it('reads nothing when no set is due', async () => {
    const t = setup([mk('s1', { theme: 'Icons' })], {});
    expect(await runBackfillBatch(t.deps)).toMatchObject({ filled: 0, stopped: 'done' });
    expect(t.reads).toEqual([]);
  });
});

describe('the line that says where the fill stands', () => {
  const st = (over: Partial<BackfillStatus>): BackfillStatus => ({ ...IDLE_BACKFILL, ...over });

  it('says nothing when no set waits for a theme and nothing went wrong', () => {
    expect(backfillLine(IDLE_BACKFILL)).toBeNull();
    expect(backfillLine(st({ phase: 'waiting', due: 0, total: 0 }))).toBeNull();
  });

  it('counts the sets dealt with while it reads: "Reading themes: 3 of 41"', () => {
    expect(backfillLine(st({ phase: 'reading', due: 38, total: 41 }))).toEqual({
      text: 'Reading themes: 3 of 41',
      tone: 'info',
      canStart: false,
    });
    // Between two batches it is waiting, and the button is there to skip the pause.
    expect(backfillLine(st({ phase: 'waiting', due: 33, total: 41 }))).toMatchObject({
      text: 'Reading themes: 8 of 41',
      canStart: true,
    });
    // More sets arrived than the run began with: the total never falls below what is due.
    expect(backfillLine(st({ phase: 'reading', due: 12, total: 5 }))?.text).toBe(
      'Reading themes: 0 of 12'
    );
  });

  it('says how many sets have no theme yet when idle, with the button', () => {
    expect(backfillLine(st({ phase: 'idle', due: 1 }))).toEqual({
      text: '1 set has no theme yet.',
      tone: 'info',
      canStart: true,
    });
    expect(backfillLine(st({ phase: 'idle', due: 5 }))?.text).toBe('5 sets have no theme yet.');
  });

  it('gives the reason it stopped, with the button, even when nothing is due any more', () => {
    for (const problem of [
      'throttled',
      'offline',
      'server',
      'refused',
      'save-failed',
      'unconfirmed',
    ] as const) {
      const line = backfillLine(st({ phase: 'stopped', due: 0, problem }));
      expect(line?.text).toBe(backfillProblemText(problem));
      expect(line?.canStart).toBe(true);
    }
    expect(backfillLine(st({ phase: 'stopped', problem: 'refused' }))?.tone).toBe('problem');
    // Kept on the device and sent later is not a failure.
    expect(backfillLine(st({ phase: 'stopped', problem: 'unconfirmed' }))?.tone).toBe('info');
  });

  it('tells a refusal by the rules what to sync, and every sentence is free of dashes', () => {
    expect(backfillProblemText('refused')).toContain('firestore.rules');
    expect(backfillProblemText('refused')).toContain('theme');
    for (const p of [
      'throttled',
      'offline',
      'server',
      'refused',
      'save-failed',
      'unconfirmed',
    ] as const) {
      expect(backfillProblemText(p)).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
