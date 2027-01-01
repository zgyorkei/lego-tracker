import { describe, expect, it, vi } from 'vitest';
import type { TableSeries } from '../../lib/minifigCodes';
import {
  CHECK_EVERY_MS,
  CHECK_KEY,
  checkGate,
  copyKey,
  createScannerTable,
  DEVICE_COPY_MS,
  MISS_WAIT_MS,
  readSourcesAnswer,
  tableProblem,
  type RemoteTable,
  type ScannerDeps,
  type SourcesAnswer,
} from './scannerTable';

// LT.SCANNER.MAKE: the code table on the page and its automatic update (the user: "if a scan failes it should check
// the trusted sources and update the codes so it can show new series as well").

const T0 = Date.parse('2027-01-01T10:00:00.000Z');

const code = (
  c: string,
  factory: 'S' | 'R' = 'S',
  sources: ('le0pard' | 'littleGex')[] = ['le0pard']
) => ({
  code: c,
  factory,
  year: null,
  sources,
});
const series = (
  id: string,
  figures: TableSeries['figures'],
  updatedAt = '2026-12-01T00:00:00.000Z'
): TableSeries => ({
  id,
  name: id,
  set: null,
  year: null,
  figures,
  updatedAt,
});

const SEED: TableSeries[] = [
  series('series-25', [
    { slug: 'sprinter', name: 'Sprinter', image: null, codes: [code('6472867')] },
  ]),
];
const NEW_SERIES: TableSeries = series('series-31', [
  {
    slug: 'first',
    name: 'First',
    image: null,
    codes: [code('6700001', 'S', ['le0pard', 'littleGex'])],
  },
]);

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get: (k: string) => data.get(k) ?? null,
    set: (k: string, v: string) => void data.set(k, v),
  };
}

function fakeRemote(initial: TableSeries[] = []) {
  let held = initial.map((s) => structuredClone(s));
  const remote = {
    reads: 0,
    writes: [] as TableSeries[][],
    readError: null as unknown,
    writeError: null as unknown,
    async read() {
      remote.reads++;
      if (remote.readError) throw remote.readError;
      return held.map((s) => structuredClone(s));
    },
    async write(list: TableSeries[]) {
      if (remote.writeError) throw remote.writeError;
      remote.writes.push(list);
      const byId = new Map(held.map((s) => [s.id, s]));
      for (const s of list) byId.set(s.id, structuredClone(s));
      held = [...byId.values()];
    },
    held: () => held,
  };
  return remote satisfies RemoteTable;
}

function setup(over: Partial<ScannerDeps> & { answer?: SourcesAnswer } = {}) {
  let clock = T0;
  const store = over.store ?? memoryStore();
  const fetchSources = vi.fn(
    async () => over.answer ?? { checkedAt: new Date(clock).toISOString(), series: [] }
  );
  const loadSeed = vi.fn(async () => ({
    fetchedAt: '2027-01-01T09:00:00.000Z',
    series: structuredClone(SEED),
  }));
  const deps: ScannerDeps = {
    remote: over.remote ?? null,
    deviceKey: over.deviceKey ?? 'uid-1',
    store,
    loadSeed: over.loadSeed ?? loadSeed,
    fetchSources: over.fetchSources ?? fetchSources,
    now: () => clock,
  };
  return {
    table: createScannerTable(deps),
    store,
    fetchSources,
    loadSeed,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe('where the table comes from', () => {
  it('without an account (Demo Mode, Drive) it is the seed, then the device copy', async () => {
    const s = setup({ deviceKey: 'demo' });
    const state = await s.table.load();
    expect(state.origin).toBe('seed');
    expect(state.series.map((x) => x.id)).toEqual(['series-25']);
    expect(state.problem).toBeNull();
  });

  it("fills an empty account with the whole seed, dated the seed's read, and keeps a device copy", async () => {
    const remote = fakeRemote();
    const s = setup({ remote });
    const state = await s.table.load();
    expect(state.origin).toBe('account');
    expect(remote.writes).toHaveLength(1);
    expect(remote.held().map((x) => x.id)).toEqual(['series-25']);
    expect(remote.held()[0].updatedAt).toBe('2027-01-01T09:00:00.000Z');
    const copy = JSON.parse(s.store.get(copyKey('uid-1'))!) as {
      origin: string;
      series: unknown[];
    };
    expect(copy.origin).toBe('account');
    expect(copy.series).toHaveLength(1);
  });

  it('uses a fresh device copy of the account with no read, and reads the account again once it is old', async () => {
    const remote = fakeRemote(SEED);
    const s = setup({ remote });
    await s.table.load();
    expect(remote.reads).toBe(1);
    expect(remote.writes).toHaveLength(0); // the account already had the seed

    const again = setup({ remote, store: s.store });
    expect((await again.table.load()).origin).toBe('device');
    expect(remote.reads).toBe(1);

    const later = setup({ remote, store: s.store });
    later.advance(DEVICE_COPY_MS + 1);
    expect((await later.table.load()).origin).toBe('account');
    expect(remote.reads).toBe(2);
  });

  it('adds what a newer seed has to a held account, never removing a code', async () => {
    const held = [
      series('series-25', [
        { slug: 'sprinter', name: 'Sprinter', image: null, codes: [code('6471966', 'R')] },
      ]),
    ];
    const remote = fakeRemote(held);
    const s = setup({ remote });
    const state = await s.table.load();
    expect(state.series[0].figures[0].codes.map((c) => c.code)).toEqual(['6471966', '6472867']);
    expect(remote.writes).toHaveLength(1);
  });

  it('says a refused read and falls back to the device copy, else the seed', async () => {
    const remote = fakeRemote();
    remote.readError = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    const s = setup({ remote });
    const state = await s.table.load();
    expect(state.origin).toBe('seed');
    expect(state.problem).toMatch(/Firebase refused to read the box codes from your account/);
    expect(state.problem).toMatch(/sync firestore\.rules/);
    expect(state.series).toHaveLength(1);
  });

  it('says a refused write but still uses the table it read', async () => {
    const remote = fakeRemote();
    remote.writeError = Object.assign(new Error('denied'), { code: 'permission-denied' });
    const state = await setup({ remote }).table.load();
    expect(state.origin).toBe('account');
    expect(state.problem).toMatch(/Firebase refused to save the box codes to your account/);
    expect(state.series).toHaveLength(1);
  });
});

describe('the automatic update on a missing code', () => {
  it('answers a code the table has with no check at all', async () => {
    const s = setup();
    const out = await s.table.resolve('6472867 245S3');
    expect(out.lookup.kind).toBe('figure');
    expect(out.check).toBeNull();
    expect(s.fetchSources).not.toHaveBeenCalled();
  });

  it('never checks the sources for a product barcode or an unreadable code', async () => {
    const s = setup();
    expect((await s.table.resolve('5702017000000')).lookup.kind).toBe('unknown-barcode');
    expect((await s.table.resolve('hello')).lookup.kind).toBe('unrecognised');
    expect(s.fetchSources).not.toHaveBeenCalled();
  });

  it('checks the sources, adds the codes both agree on to the account, and looks the code up again', async () => {
    const remote = fakeRemote(SEED);
    const s = setup({
      remote,
      answer: { checkedAt: '2027-01-01T10:00:00.000Z', series: [NEW_SERIES] },
    });
    const out = await s.table.resolve('6700001');
    expect(s.fetchSources).toHaveBeenCalledTimes(1);
    expect(out.lookup.kind).toBe('figure');
    expect(out.check).toEqual({ kind: 'added', added: 1, checkedAt: '2027-01-01T10:00:00.000Z' });
    expect(remote.held().map((x) => x.id)).toEqual(['series-25', 'series-31']);
    expect(s.table.current()?.series.map((x) => x.id)).toEqual(['series-25', 'series-31']);
    // the device copy has it too, so the next open finds it with no read
    expect(s.store.get(copyKey('uid-1'))).toContain('6700001');
  });

  it('reads the account again before it writes, so codes another device added are kept', async () => {
    const remote = fakeRemote(SEED);
    const s = setup({ remote, answer: { checkedAt: 'x', series: [NEW_SERIES] } });
    await s.table.load();
    // another device adds a series meanwhile
    await remote.write([
      series('series-26', [{ slug: 'a', name: 'A', image: null, codes: [code('6500001')] }]),
    ]);
    await s.table.resolve('6700001');
    expect(
      s.table
        .current()
        ?.series.map((x) => x.id)
        .sort()
    ).toEqual(['series-25', 'series-26', 'series-31']);
  });

  it('checks at most once an hour on a device', async () => {
    const s = setup();
    await s.table.resolve('6999991');
    expect(s.fetchSources).toHaveBeenCalledTimes(1);
    const soon = await s.table.resolve('6999992');
    expect(s.fetchSources).toHaveBeenCalledTimes(1);
    expect(soon.check).toEqual({ kind: 'waiting', reason: 'hourly', until: T0 + CHECK_EVERY_MS });
    s.advance(CHECK_EVERY_MS);
    await s.table.resolve('6999992');
    expect(s.fetchSources).toHaveBeenCalledTimes(2);
  });

  it('lets a code still missing after a check wait a day before it asks again', async () => {
    const s = setup();
    const first = await s.table.resolve('6999991');
    expect(first.lookup.kind).toBe('not-in-table');
    expect(first.check?.kind).toBe('nothing-new');
    s.advance(CHECK_EVERY_MS + 1);
    const again = await s.table.resolve('6999991');
    expect(again.check).toMatchObject({
      kind: 'waiting',
      reason: 'code',
      until: T0 + MISS_WAIT_MS,
    });
    expect(s.fetchSources).toHaveBeenCalledTimes(1);
    s.advance(MISS_WAIT_MS);
    await s.table.resolve('6999991');
    expect(s.fetchSources).toHaveBeenCalledTimes(2);
  });

  it('counts a failed check as the hour, and says why it failed', async () => {
    const fetchSources = vi.fn(async (): Promise<SourcesAnswer> => {
      throw new Error('The code sources could not both be read');
    });
    const s = setup({ fetchSources });
    const out = await s.table.resolve('6999991');
    expect(out.check).toEqual({
      kind: 'failed',
      message: 'The code sources could not both be read',
    });
    expect((await s.table.resolve('6999992')).check?.kind).toBe('waiting');
    expect(fetchSources).toHaveBeenCalledTimes(1);
    const record = JSON.parse(s.store.get(CHECK_KEY)!) as { lastCheck: number; misses: object };
    expect(record.lastCheck).toBe(T0);
    // a failed read is not a miss: the code may ask again after the hour
    expect(record.misses).toEqual({});
  });

  it('keeps the new codes on the device when the account refuses the write, and says so', async () => {
    const remote = fakeRemote(SEED);
    const s = setup({ remote, answer: { checkedAt: 'x', series: [NEW_SERIES] } });
    await s.table.load();
    remote.writeError = Object.assign(new Error('denied'), { code: 'permission-denied' });
    const out = await s.table.resolve('6700001');
    expect(out.lookup.kind).toBe('figure');
    expect(s.table.current()?.problem).toMatch(/Firebase refused to save/);
    expect(s.store.get(copyKey('uid-1'))).toContain('6700001');
  });
});

describe('the gate, the words and the answer', () => {
  it('waits for the code first, then the hour', () => {
    expect(checkGate({ lastCheck: 0, misses: {} }, '6999991', T0)).toBeNull();
    expect(checkGate({ lastCheck: T0 - 10, misses: {} }, '6999991', T0)).toEqual({
      until: T0 - 10 + CHECK_EVERY_MS,
      reason: 'hourly',
    });
    expect(checkGate({ lastCheck: 0, misses: { '6999991': T0 - 10 } }, '6999991', T0)).toEqual({
      until: T0 - 10 + MISS_WAIT_MS,
      reason: 'code',
    });
  });

  it('words a refusal by the rules apart from another failure', () => {
    expect(tableProblem({ code: 'permission-denied' }, false)).toMatch(/must allow minifigCodes/);
    expect(tableProblem(new Error('The client is offline'), true)).toBe(
      'Could not save the box codes to your account. The client is offline. The codes on this device are used meanwhile.'
    );
    expect(tableProblem('odd', false)).toBe(
      'Could not read the box codes from your account. The codes on this device are used meanwhile.'
    );
  });

  it("never trusts the server's answer: an error is thrown, a malformed series dropped", () => {
    expect(() => readSourcesAnswer({ error: 'The code sources could not both be read' })).toThrow(
      'The code sources could not both be read'
    );
    const answer = readSourcesAnswer({
      checkedAt: '2027-01-01T10:00:00.000Z',
      series: [
        NEW_SERIES,
        { id: '../bad', name: 'x', figures: [] },
        { id: 'no-name', figures: [] },
        7,
      ],
    });
    expect(answer.checkedAt).toBe('2027-01-01T10:00:00.000Z');
    expect(answer.series.map((x) => x.id)).toEqual(['series-31']);
  });
});
