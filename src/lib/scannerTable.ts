import {
  addNewCodes,
  lookupScan,
  readScan,
  tableDate,
  toTableSeries,
  type Lookup,
  type ScanRead,
  type TableSeries,
} from '../../lib/minifigCodes';

/**
 * The Scanner's code table on the page (LT.SCANNER.MAKE; the user, 1 Jan 2027: "the barcode scanner should have an
 * automatic update, so if a scan failes it should check the trusted sources and update the codes so it can show new
 * series as well - so storing the data in firebase is probably better then the json solution").
 *
 * Where the table lives:
 *   account  Firestore `minifigCodes/{uid}/series/{seriesId}` (one document per series, about a dozen), for a
 *            signed-in Firestore account. Started from the seed when empty; a newer seed's codes are added on a read.
 *   device   a copy in localStorage (`bt.scanner.codes.v1.<key>`), used while under 12 hours old so a scan costs no
 *            Firestore read; Demo Mode and the Drive backend have only this and the seed.
 *   seed     lib/minifig-codes-seed.json (le0pard/lego-scanner, MIT), loaded lazily.
 *
 * The automatic update: a figure code the table lacks asks GET /api/minifig-codes/sources (the codes both open sources
 * list for the same figure), adds only what is new, writes the series that changed and looks the code up again. At
 * most one such check an hour on a device, and a code still missing after a check waits 24 hours before it can start
 * another (`bt.scanner.check.v1`), so a box no source knows does not keep asking.
 *
 * Plain TypeScript with the storage, the account and the network handed in (`ScannerDeps`), so it is tested without a
 * browser; `useScannerTable` wires it.
 */

export const DEVICE_COPY_MS = 12 * 60 * 60_000;
export const CHECK_EVERY_MS = 60 * 60_000;
export const MISS_WAIT_MS = 24 * 60 * 60_000;
export const CHECK_KEY = 'bt.scanner.check.v1';
export const copyKey = (key: string): string => `bt.scanner.codes.v1.${key}`;

export interface RemoteTable {
  read(): Promise<TableSeries[]>;
  write(series: TableSeries[]): Promise<void>;
}

export interface KeyValue {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export interface SourcesAnswer {
  checkedAt: string;
  series: TableSeries[];
}

export interface ScannerDeps {
  /** The account's table (Firestore), or null where there is none (Demo Mode, the Drive backend). */
  remote: RemoteTable | null;
  /** The device copy's key: the account's uid, or 'demo' / 'local'. */
  deviceKey: string;
  store: KeyValue;
  loadSeed(): Promise<{ fetchedAt: string; series: TableSeries[] }>;
  fetchSources(): Promise<SourcesAnswer>;
  now(): number;
}

export type TableOrigin = 'account' | 'device' | 'seed';

export interface TableState {
  series: TableSeries[];
  origin: TableOrigin;
  /** The newest write of the table, for "codes updated ...". */
  date: string | null;
  /** Why the account's table could not be used, said on the page (the seed or the device copy is used instead). */
  problem: string | null;
}

export type CheckOutcome =
  | { kind: 'added'; added: number; checkedAt: string }
  | { kind: 'nothing-new'; checkedAt: string }
  | { kind: 'waiting'; until: number; reason: 'hourly' | 'code' }
  | { kind: 'failed'; message: string };

export interface Resolved {
  lookup: Lookup;
  /** What the automatic update did, for a figure code the table lacked; null when no check was due to run. */
  check: CheckOutcome | null;
}

interface DeviceCopy {
  savedAt: number;
  origin: TableOrigin;
  series: TableSeries[];
}

interface CheckRecord {
  lastCheck: number;
  misses: Record<string, number>;
}

const codeOf = (err: unknown): string | undefined =>
  typeof (err as { code?: unknown } | null)?.code === 'string'
    ? (err as { code: string }).code
    : undefined;

/** Why the account's table could not be read or written, in the words dealSaveError uses for a refusal. */
export function tableProblem(err: unknown, writing: boolean): string {
  const act = writing
    ? 'save the box codes to your account'
    : 'read the box codes from your account';
  if (codeOf(err) === 'permission-denied') {
    return `Firebase refused to ${act}. The Firestore rules in your Firebase project are probably older than this app: sync firestore.rules (it must allow minifigCodes), then try again. The codes on this device are used meanwhile.`;
  }
  const message = err instanceof Error ? err.message.trim() : '';
  const detail = message ? ` ${/[.!?]$/.test(message) ? message : `${message}.`}` : '';
  return `Could not ${act}.${detail} The codes on this device are used meanwhile.`;
}

/** Whether the automatic update may run now for `code`, and if not, until when and why. */
export function checkGate(
  record: CheckRecord,
  code: string,
  now: number
): { until: number; reason: 'hourly' | 'code' } | null {
  const missed = record.misses[code];
  if (missed != null && now - missed < MISS_WAIT_MS)
    return { until: missed + MISS_WAIT_MS, reason: 'code' };
  if (now - record.lastCheck < CHECK_EVERY_MS)
    return { until: record.lastCheck + CHECK_EVERY_MS, reason: 'hourly' };
  return null;
}

const readSeries = (raw: unknown): TableSeries[] =>
  Array.isArray(raw)
    ? raw
        .map((s: unknown) => {
          const id = s !== null && typeof s === 'object' ? (s as { id?: unknown }).id : undefined;
          return toTableSeries(typeof id === 'string' ? id : '', s);
        })
        .filter((s): s is TableSeries => s != null && /^[a-z0-9][a-z0-9-]*$/.test(s.id))
    : [];

export function createScannerTable(deps: ScannerDeps) {
  let state: TableState | null = null;
  let loading: Promise<TableState> | null = null;

  const readJson = <T>(key: string): T | null => {
    try {
      const raw = deps.store.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  };
  const writeJson = (key: string, value: unknown) => {
    try {
      deps.store.set(key, JSON.stringify(value));
    } catch {
      // Best effort: a full or blocked storage only costs the next open a read.
    }
  };

  const readCopy = (): DeviceCopy | null => {
    const copy = readJson<DeviceCopy>(copyKey(deps.deviceKey));
    if (!copy || typeof copy.savedAt !== 'number') return null;
    const series = readSeries(copy.series);
    return series.length > 0 ? { savedAt: copy.savedAt, origin: copy.origin, series } : null;
  };
  const saveCopy = (series: TableSeries[], origin: TableOrigin) =>
    writeJson(copyKey(deps.deviceKey), {
      savedAt: deps.now(),
      origin,
      series,
    } satisfies DeviceCopy);

  const readRecord = (): CheckRecord => {
    const r = readJson<CheckRecord>(CHECK_KEY);
    return {
      lastCheck: typeof r?.lastCheck === 'number' ? r.lastCheck : 0,
      misses: r?.misses && typeof r.misses === 'object' ? r.misses : {},
    };
  };
  const saveRecord = (record: CheckRecord) => {
    const now = deps.now();
    const misses = Object.fromEntries(
      Object.entries(record.misses).filter(([, at]) => now - at < MISS_WAIT_MS)
    );
    writeJson(CHECK_KEY, { lastCheck: record.lastCheck, misses });
  };

  const settle = (
    series: TableSeries[],
    origin: TableOrigin,
    problem: string | null
  ): TableState => {
    state = { series, origin, date: tableDate(series), problem };
    return state;
  };

  async function readAccount(remote: RemoteTable): Promise<TableState> {
    const seed = await deps.loadSeed();
    const held = await remote.read();
    const now = new Date(deps.now()).toISOString();
    // An empty account gets the whole seed; a held one gets what a newer seed adds (never a removal).
    const merged = addNewCodes(held, seed.series, held.length === 0 ? seed.fetchedAt : now);
    let problem: string | null = null;
    if (merged.changed.length > 0) {
      try {
        await remote.write(merged.changed);
      } catch (err) {
        problem = tableProblem(err, true);
      }
    }
    saveCopy(merged.table, 'account');
    return settle(merged.table, 'account', problem);
  }

  /** The table to look codes up in: the device copy while fresh, else the account's, else the seed. */
  async function load(force = false): Promise<TableState> {
    if (state && !force) return state;
    if (loading) return loading;
    loading = (async () => {
      const copy = readCopy();
      const fresh = copy != null && deps.now() - copy.savedAt < DEVICE_COPY_MS;
      if (!deps.remote) {
        if (copy) return settle(copy.series, 'device', null);
        const seed = await deps.loadSeed();
        return settle(seed.series, 'seed', null);
      }
      if (fresh && !force && copy.origin === 'account') return settle(copy.series, 'device', null);
      try {
        return await readAccount(deps.remote);
      } catch (err) {
        const problem = tableProblem(err, false);
        if (copy) return settle(copy.series, 'device', problem);
        const seed = await deps.loadSeed();
        return settle(seed.series, 'seed', problem);
      }
    })().finally(() => {
      loading = null;
    });
    return loading;
  }

  /** Reads a payload (or a typed code), looks it up, and runs the automatic update for a missing figure code. */
  async function resolve(input: string | ScanRead): Promise<Resolved> {
    const read = typeof input === 'string' ? readScan(input) : input;
    const table = await load();
    const lookup = lookupScan(table.series, read);
    if (lookup.kind !== 'not-in-table' || read.kind !== 'figure-code')
      return { lookup, check: null };

    const record = readRecord();
    const now = deps.now();
    const gate = checkGate(record, read.code, now);
    if (gate) return { lookup, check: { kind: 'waiting', ...gate } };
    // Counted before the request goes out, so a failing source is not asked again within the hour either.
    record.lastCheck = now;
    saveRecord(record);

    let answer: SourcesAnswer;
    try {
      answer = await deps.fetchSources();
    } catch (err) {
      return {
        lookup,
        check: {
          kind: 'failed',
          message: err instanceof Error ? err.message : 'The sources could not be read',
        },
      };
    }
    // Read the account again first, so codes another device added meanwhile are kept.
    let current = table.series;
    let origin = table.origin;
    let problem = table.problem;
    if (deps.remote) {
      try {
        current = await deps.remote.read();
        origin = 'account';
      } catch (err) {
        problem = tableProblem(err, false);
      }
    }
    const merged = addNewCodes(current, answer.series, new Date(now).toISOString());
    if (deps.remote && merged.changed.length > 0 && origin === 'account') {
      try {
        await deps.remote.write(merged.changed);
        problem = null;
      } catch (err) {
        problem = tableProblem(err, true);
      }
    }
    saveCopy(merged.table, origin === 'seed' ? 'device' : origin);
    settle(merged.table, origin === 'seed' ? 'device' : origin, problem);

    const again = lookupScan(merged.table, read);
    if (again.kind === 'not-in-table') {
      record.misses[read.code] = now;
      saveRecord(record);
    }
    const check: CheckOutcome =
      merged.added > 0
        ? { kind: 'added', added: merged.added, checkedAt: answer.checkedAt }
        : { kind: 'nothing-new', checkedAt: answer.checkedAt };
    return { lookup: again, check };
  }

  return { load, resolve, current: () => state };
}

export type ScannerTable = ReturnType<typeof createScannerTable>;

/** The answer of GET /api/minifig-codes/sources, checked (the page never trusts the shape). */
export function readSourcesAnswer(json: unknown): SourcesAnswer {
  const body = (json ?? {}) as { checkedAt?: unknown; series?: unknown; error?: unknown };
  if (typeof body.error === 'string') throw new Error(body.error);
  return {
    checkedAt: typeof body.checkedAt === 'string' ? body.checkedAt : new Date().toISOString(),
    series: readSeries(body.series),
  };
}

export { readSeries as readTableSeries };
