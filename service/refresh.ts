// Brick Tracker's price refresh in the local service (CHROME.LT.REFRESH): what
// the desktop app's 04:00 run does in its window (App.tsx: read every set's
// market prices with the local browser, write them and a price-history row
// per set), run by the service with no window open, on the machine that holds
// the app's lease.
//
// It reads and writes Firestore as the app's clients do (the same fields, the
// same history rows, src/lib/priceRefresh.ts). The day's run is the desktop
// app's own fixed-id request (refreshRequests/daily-<uid>-<day>, src/lib/
// desktopWorker.ts): the service creates or claims it before it runs, so a
// desktop app still signed in somewhere and this service run the day once
// between them, and every device sees when it is done.
//
// Which account: BRICK_TRACKER_UID when the user set it on this PC, else the
// one the Chrome app named (POST /account), kept in Firestore at
// localService/lego-tracker so the other machine's service knows it too. No
// client can read or write that document (the rules' default deny); the
// service account reaches it through IAM.

import fs from 'node:fs';
import path from 'node:path';
import { newAutoId, isValidDocId } from '../lib/data/ids.js';
import { shownPriceSources } from '../lib/priceSources.js';
import { isScraperUnavailable } from '../lib/scraperErrors.js';
import { SET_NUMBER_RE } from '../lib/setNumber.js';
import { quotaDay } from '../src/lib/dailyRun';
import {
  dailyRequestId,
  dailyRunAction,
  newRequest,
  REFRESH_REQUESTS_COLLECTION,
  shouldClaim,
  type RefreshRequest,
} from '../src/lib/desktopWorker';
import { priceRefreshWrites } from '../src/lib/priceRefresh';
import type { LegoSet, MarketPrices, PriceSource } from '../src/types';
import type { FirestoreRest, RestWrite } from './firestoreRest';

export const DAILY_AT = '04:00';
export const ACCOUNT_DOC = 'localService/lego-tracker';
export const UID_VARIABLE = 'BRICK_TRACKER_UID';
export const STATUS_FILE = 'status.json';
/** Sets priced per batch: each batch's results are written before the next starts. */
export const CHUNK = 10;
export const NO_ACCOUNT =
  'No account to refresh yet: open Brick Tracker on a PC where the service holds the lease, or set BRICK_TRACKER_UID';

export type RunKind = 'daily' | 'manual';

export interface LastRun {
  kind: RunKind;
  /** The refresh day (04:00 to 03:59) of a daily run. */
  day?: string;
  startedAt: string;
  finishedAt: string;
  outcome: 'done' | 'failed' | 'skipped';
  /** The machine that ran it (the service's machine name). */
  machine: string;
  sets: number;
  /** Sets whose prices were written. */
  priced: number;
  note?: string;
}

export interface RefreshStatus {
  machine: string;
  dailyAt: string;
  account: { uid: string; from: 'environment' | 'app' } | null;
  running: { kind: RunKind; done: number; total: number } | null;
  lastRun: LastRun | null;
}

export interface RefreshDeps {
  /** Firestore as the lease's service account; throws (in words) when it is not set up on this machine. */
  store: () => FirestoreRest;
  /** The sets' market prices from the sources, as POST /api/prices-batch answers (lib/server-api.ts). */
  prices: (setNumbers: string[], sources: PriceSource[]) => Promise<Record<string, MarketPrices>>;
  machine: { id: string; name: string };
  dataDir: string;
  log: { info(message: string): void; warn(message: string): void };
  env?: Record<string, string | undefined>;
  now?: () => Date;
}

type SetRow = Pick<LegoSet, 'id' | 'setNumber' | 'name' | 'productImage'>;

const firstLine = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 300);

function readSavedRun(file: string): LastRun | null {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { lastRun?: LastRun } | null;
    return saved?.lastRun ?? null;
  } catch {
    return null;
  }
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1), 'utf8');
  fs.renameSync(tmp, file);
}

export function createRefreshJob(deps: RefreshDeps) {
  const now = deps.now ?? (() => new Date());
  const env = () => deps.env ?? process.env;
  const statusFile = path.join(deps.dataDir, STATUS_FILE);
  let lastRun: LastRun | null = readSavedRun(statusFile);
  let account: RefreshStatus['account'] = null;
  let running: RefreshStatus['running'] = null;
  let queue: Promise<unknown> = Promise.resolve();

  /** The account: the environment's, else the one the app named (read from Firestore). */
  const loadAccount = async (): Promise<RefreshStatus['account']> => {
    const fromEnv = env()[UID_VARIABLE]?.trim();
    if (fromEnv) {
      if (isValidDocId(fromEnv)) return (account = { uid: fromEnv, from: 'environment' });
      deps.log.warn(`${UID_VARIABLE} is not a Firebase user id; it is ignored`);
    }
    const doc = await deps.store().get(ACCOUNT_DOC);
    const uid = doc?.data.uid;
    return (account = isValidDocId(uid) ? { uid, from: 'app' } : null);
  };

  const record = (run: LastRun) => {
    lastRun = run;
    try {
      writeJson(statusFile, { lastRun });
    } catch (e) {
      deps.log.warn(`${STATUS_FILE} could not be written (${firstLine(e)})`);
    }
  };

  /** The account's sets and the shops it prices them from (the page's list, src/hooks/usePriceSources.ts). */
  const loadAccountData = async (
    uid: string
  ): Promise<{ sets: SetRow[]; sources: PriceSource[] }> => {
    const db = deps.store();
    const docs = await db.where('sets', 'userId', uid);
    const sets = docs
      .map((d) => ({
        id: d.id,
        setNumber: d.data.setNumber as string,
        name: typeof d.data.name === 'string' ? d.data.name : '',
        productImage: typeof d.data.productImage === 'string' ? d.data.productImage : null,
      }))
      .filter((s) => typeof s.setNumber === 'string' && SET_NUMBER_RE.test(s.setNumber));
    const settings = await db.get(`userSettings/${uid}`);
    const stored = Array.isArray(settings?.data.priceSources)
      ? (settings.data.priceSources as PriceSource[])
      : null;
    return { sets, sources: shownPriceSources(stored) as PriceSource[] };
  };

  /** Prices the sets a batch at a time and writes each set's results; the count written. */
  const priceSets = async (sets: SetRow[], sources: PriceSource[], signal?: AbortSignal) => {
    const db = deps.store();
    const today = now().toISOString().split('T')[0];
    let priced = 0;
    for (let i = 0; i < sets.length; i += CHUNK) {
      if (signal?.aborted) throw new Error('The service stopped before the refresh ended');
      const chunk = sets.slice(i, i + CHUNK);
      const prices = await deps.prices([...new Set(chunk.map((s) => s.setNumber))], sources);
      for (const set of chunk) {
        const marketPrices = prices[set.setNumber];
        if (!marketPrices) continue;
        const { setUpdate, historyEntry } = priceRefreshWrites(
          set,
          marketPrices,
          sources,
          today,
          now().getTime()
        );
        const writes: RestWrite[] = [
          {
            path: `sets/${set.id}`,
            fields: setUpdate,
            mask: Object.keys(setUpdate),
            serverTime: ['updatedAt'],
            precondition: { exists: true },
          },
          {
            path: `sets/${set.id}/priceHistory/${newAutoId()}`,
            fields: historyEntry,
            serverTime: ['createdAt'],
            precondition: { exists: false },
          },
        ];
        // false: the set was deleted while the run was on
        if (await db.commit(writes)) priced++;
      }
      if (running) running = { ...running, done: Math.min(i + CHUNK, sets.length) };
    }
    return priced;
  };

  /**
   * Takes the day's request: creates it as running, claims one a desktop app
   * made and nobody took yet, or makes a failed or abandoned one fresh (as
   * scheduleDailyRun does). 'done': some device ran today's; 'elsewhere': a
   * desktop app is on it now.
   */
  const claimDaily = async (
    uid: string,
    day: string,
    setIds: string[]
  ): Promise<'claimed' | 'done' | 'elsewhere'> => {
    const db = deps.store();
    const at = REFRESH_REQUESTS_COLLECTION + '/' + dailyRequestId(uid, day);
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = await db.get(at);
      const existing = doc?.data as RefreshRequest | undefined;
      const t = now();
      const action = dailyRunAction(existing, t.getTime());
      if (action === 'done') return 'done';
      if (action === 'wait') {
        if (!doc || !shouldClaim(existing, t.getTime())) return 'elsewhere';
        const claim: RestWrite = {
          path: at,
          fields: { status: 'running', claimedAt: t.toISOString() },
          mask: ['status', 'claimedAt'],
          precondition: { version: doc.version },
        };
        if (await db.commit([claim])) return 'claimed';
        continue;
      }
      const fresh = {
        ...newRequest(uid, 'prices', setIds, t),
        status: 'running',
        claimedAt: t.toISOString(),
      };
      const write: RestWrite = {
        path: at,
        fields: fresh,
        precondition: doc ? { version: doc.version } : { exists: false },
      };
      if (await db.commit([write])) return 'claimed';
    }
    return 'elsewhere';
  };

  const finishDaily = async (uid: string, day: string, error?: string) => {
    const fields: Record<string, unknown> = {
      status: error ? 'failed' : 'done',
      finishedAt: now().toISOString(),
      ...(error ? { error: error.slice(0, 300) } : {}),
    };
    await deps.store().commit([
      {
        path: `${REFRESH_REQUESTS_COLLECTION}/${dailyRequestId(uid, day)}`,
        fields,
        mask: Object.keys(fields),
        precondition: { exists: true },
      },
    ]);
  };

  /** One run, after the one before it (a refresh drives one browser). Rejects when it failed. */
  const run = (kind: RunKind, signal?: AbortSignal): Promise<LastRun> => {
    const next = queue.then(async () => {
      const startedAt = now().toISOString();
      const base = { kind, startedAt, machine: deps.machine.name, sets: 0, priced: 0 };
      let day: string | undefined;
      let uid: string | undefined;
      let claimed = false;
      running = { kind, done: 0, total: 0 };
      try {
        const acct = await loadAccount();
        if (!acct) throw new Error(NO_ACCOUNT);
        uid = acct.uid;
        const { sets, sources } = await loadAccountData(uid);
        running = { kind, done: 0, total: sets.length };
        if (kind === 'daily') {
          day = quotaDay(now());
          const claim = await claimDaily(
            uid,
            day,
            sets.map((s) => s.id)
          );
          if (claim !== 'claimed') {
            const note =
              claim === 'done'
                ? "Today's refresh was already done"
                : "A desktop app is running today's refresh";
            deps.log.info(`prices: ${note.toLowerCase()}; nothing to do here`);
            const skipped: LastRun = {
              ...base,
              day,
              finishedAt: now().toISOString(),
              outcome: 'skipped',
              note,
            };
            record(skipped);
            return skipped;
          }
          claimed = true;
        }
        const priced = await priceSets(sets, sources, signal);
        if (claimed && uid && day) await finishDaily(uid, day);
        const done: LastRun = {
          ...base,
          ...(day ? { day } : {}),
          finishedAt: now().toISOString(),
          outcome: 'done',
          sets: sets.length,
          priced,
        };
        deps.log.info(`prices: ${kind} refresh done, ${priced} of ${sets.length} sets written`);
        record(done);
        return done;
      } catch (e) {
        const why = isScraperUnavailable(e) ? e.message : firstLine(e);
        if (claimed && uid && day) await finishDaily(uid, day, why).catch(() => {});
        deps.log.warn(`prices: the ${kind} refresh failed: ${why}`);
        record({
          ...base,
          ...(day ? { day } : {}),
          finishedAt: now().toISOString(),
          outcome: 'failed',
          sets: running?.total ?? 0,
          priced: 0,
          note: why,
        });
        throw e instanceof Error ? e : new Error(why);
      } finally {
        running = null;
      }
    });
    queue = next.catch(() => {});
    return next;
  };

  return {
    /** The 04:00 run (the kit claims its slot through the lease first). */
    runDaily: (signal?: AbortSignal) => run('daily', signal),
    /** "Refresh now": starts a run unless one is on; the page follows it through status(). */
    refreshNow(signal?: AbortSignal): { started: boolean } {
      if (running) return { started: false };
      void run('manual', signal).catch(() => {});
      return { started: true };
    },
    async status(): Promise<RefreshStatus> {
      if (!running) await loadAccount().catch(() => {});
      return { machine: deps.machine.name, dailyAt: DAILY_AT, account, running, lastRun };
    },
    /**
     * The account the Chrome app is signed in to: taken when none is set yet,
     * or with `replace`. Refused while the environment names one.
     */
    async setAccount(uid: string, replace = false): Promise<'set' | 'kept' | 'environment'> {
      const current = await loadAccount();
      if (current?.from === 'environment') return current.uid === uid ? 'kept' : 'environment';
      if (current && (current.uid === uid || !replace)) return 'kept';
      await deps.store().commit([
        {
          path: ACCOUNT_DOC,
          fields: { uid, setAt: now().toISOString(), setOn: deps.machine.name },
        },
      ]);
      account = { uid, from: 'app' };
      deps.log.info('prices: the Chrome app named the account to refresh');
      return 'set';
    },
  };
}

export type RefreshJob = ReturnType<typeof createRefreshJob>;
