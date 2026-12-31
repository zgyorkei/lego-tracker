// Brick Tracker's price refresh in the local service (CHROME.LT.REFRESH): what
// the desktop app's 04:00 run does in its window (App.tsx: read the market
// prices of the planned sets with the local browser, write them and a
// price-history row per set), run by the service with no window open, on the
// machine that holds the app's lease. A purchased set (status 'ordered') is not
// priced anywhere: needsPriceRefresh in src/lib/priceRefresh.ts.
//
// It reads and writes Firestore as the app's clients do (the same fields, the
// same history rows, src/lib/priceRefresh.ts). The day's run is the desktop
// app's own fixed-id request (refreshRequests/daily-<uid>-<day>, src/lib/
// desktopWorker.ts): the service creates or claims it before it runs, so a
// desktop app still signed in somewhere and this service run the day once
// between them, and every device sees when it is done.
//
// The same queue runs the refreshes the website hands over (CHROME.LT.WORKER,
// service/worker.ts finds them): runRequest claims one when its turn comes, as
// the desktop app's worker does, and reads set details as well as prices.
//
// Which account: BRICK_TRACKER_UID when the user set it on this PC, else the
// one the Chrome app named (POST /account), kept in Firestore at
// localService/lego-tracker so the other machine's service knows it too. No
// client can read or write that document (the rules' default deny); the
// service account reaches it through IAM.

import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { newAutoId, isValidDocId } from '../lib/data/ids.js';
import { isSetUpdatableField } from '../lib/data/setFields.js';
import { isPriceQuote } from '../lib/priceQuote.js';
import { shownPriceSources } from '../lib/priceSources.js';
import { isScraperUnavailable } from '../lib/scraperErrors.js';
import { mapWithConcurrency } from '../lib/server-api.js';
import { SET_NUMBER_RE } from '../lib/setNumber.js';
import { quotaDay } from '../src/lib/dailyRun';
import type { ReadTally } from './readMeter';
import {
  detailsRefreshWrites,
  wantsMinifigures,
  type SetDetailsAnswer,
} from '../src/lib/detailsRefresh';
import {
  dailyRequestId,
  dailyRunAction,
  newRequest,
  REFRESH_REQUESTS_COLLECTION,
  shouldClaim,
  type RefreshKind,
  type RefreshRequest,
  type RequestResult,
} from '../src/lib/desktopWorker';
import { priceRefreshWrites, setsToPrice } from '../src/lib/priceRefresh';
import { isFirestoreQuotaError, type QuotaMemory } from '../src/lib/quotaReset';
import { wantsTheme } from '../src/lib/theme';
import type {
  LegoSet,
  MarketPrices,
  Minifigure,
  MinifigureStatus,
  PriceSource,
} from '../src/types';
import type { FirestoreRest, RestDoc, RestWrite } from './firestoreRest';

export const DAILY_AT = '04:00';
export const ACCOUNT_DOC = 'localService/lego-tracker';
export const UID_VARIABLE = 'BRICK_TRACKER_UID';
/** How long the account the app named is kept before Firestore is asked again (see loadAccount). */
export const ACCOUNT_CACHE_MS = 30 * 60_000;
export const STATUS_FILE = 'status.json';
/** Sets priced per batch: each batch's results are written before the next starts. */
export const CHUNK = 10;
/** Sets of a request read at the same time (one read each, see loadAccountData). */
const SET_READS_AT_ONCE = 5;
/** Between two sets' details, as the page's refresh waits. */
export const SET_GAP_MS = 500;
export const NO_ACCOUNT =
  'No account to refresh yet: open Brick Tracker on a PC where the service holds the lease, or set BRICK_TRACKER_UID';
export const STOPPED = 'The service stopped before the refresh ended';
const NOT_CLAIMED = 'Another device took the request, or the website stopped waiting';
/** The sets rule's cap on a name. */
const MAX_NAME = 200;
const REFRESH_KINDS: readonly string[] = ['all', 'details', 'prices'] satisfies RefreshKind[];

/**
 * The error a run ends with when the service is stopped (the tray's Exit, an update, the host going
 * down) between two batches or sets (DK.TRAY.EXIT.LT-CHECK). It carries what the run had written
 * by then, so the run's record can say how far it got.
 */
class StoppedError extends Error {
  constructor(readonly written: number) {
    super(STOPPED);
    this.name = 'StoppedError';
  }
}

/**
 * What a run found, set by set (LT.PHONE.LOOKUP-FEEDBACK): `found` is a set the run wrote something for, `nothing` one
 * it read properly and found nothing to save for, `failed` one it could not read. A request's `result` is this plus
 * the number of the named sets that exist (`RequestResult`, src/lib/desktopWorker.ts).
 */
export interface RunTally {
  found: number;
  nothing: number;
  failed: number;
  /** Prices only: the shops with a price, added over the sets, and the shops asked for each. */
  quotes?: number;
  sources?: number;
}

/** daily: the 04:00 run. manual: "Refresh now". request: a refresh the website handed over. */
export type RunKind = 'daily' | 'manual' | 'request';

export interface LastRun {
  kind: RunKind;
  /** The refresh day (04:00 to 03:59) of a daily run. */
  day?: string;
  startedAt: string;
  finishedAt: string;
  /**
   * stopped: the service was stopped under the run (the tray's Exit closed the app): not a failure, so
   * it counts for nothing against the day, and the run starts again when the app opens.
   */
  outcome: 'done' | 'failed' | 'skipped' | 'stopped';
  /** The machine that ran it (the service's machine name). */
  machine: string;
  /** The sets the run was about: those it priced (planned ones only), or those named for a details-only request. */
  sets: number;
  /** Sets whose prices were written (their details, for a request for details only). */
  priced: number;
  note?: string;
}

/** Set details through the service's browser, as the set-details, minifigure and image routes read them. */
export interface DetailsReader {
  /**
   * GET /api/lego/:setNumber's answer, or null when neither LEGO.com nor Brickset knows the set.
   * `needTheme` false: the set has its theme, so no Brickset page is read just for it.
   */
  set(setNumber: string, needTheme: boolean): Promise<SetDetailsAnswer | null>;
  minifigures(setNumber: string): Promise<Minifigure[]>;
  /** Adds the images it finds to `found`, by set number. */
  images(setNumbers: string[], found: Record<string, string>): Promise<void>;
}

/**
 * A daily run that Firestore's free quota stopped (LT.FIRESTORE-QUOTA.FIX-8), or that the
 * service's own stop cut off (the tray's Exit, DK.TRAY.EXIT.LT-CHECK), kept in the status file
 * beside the last run (a later manual or website run replaces `lastRun`, not this): the one
 * catch-up after the reset (after the stop, as soon as the service runs again) makes it up, once,
 * while the refresh day it belongs to is still today.
 */
export interface MissedDaily {
  day: string;
  /** When the quota is back (the reset and a little), ISO; for a stop, when it stopped. */
  until: string;
  /** The stopped run's own window: a request it left behind with a claim inside it is its own. */
  startedAt: string;
  finishedAt: string;
}

export interface RefreshStatus {
  machine: string;
  dailyAt: string;
  account: { uid: string; from: 'environment' | 'app' } | null;
  running: { kind: RunKind; done: number; total: number } | null;
  lastRun: LastRun | null;
  /** Set while Firestore's free quota is used up: until when, and the sentence for it. */
  quota: { until: string; text: string } | null;
  /** The day's run the quota stopped, which runs once after the reset. */
  missedDaily: { day: string; until: string } | null;
  /**
   * What this service has read from Firestore since the quota last reset, by collection
   * (service/readMeter.ts): its own share of the free 50,000 reads, for whoever looks at /status.
   */
  reads?: ReadTally;
}

export interface RefreshDeps {
  /** Firestore as the lease's service account; throws (in words) when it is not set up on this machine. */
  store: () => FirestoreRest;
  /**
   * What the service remembers of the free quota being used up (shared with the
   * Firestore store, service/firestoreRest.ts). Without it a quota failure is any other.
   */
  quota?: QuotaMemory;
  /** This service's own count of what it read since the quota last reset (service/readMeter.ts). */
  reads?: () => ReadTally;
  /** The sets' market prices from the sources, as POST /api/prices-batch answers (lib/server-api.ts). */
  prices: (setNumbers: string[], sources: PriceSource[]) => Promise<Record<string, MarketPrices>>;
  /** For the website's requests that ask for set details. */
  details?: DetailsReader;
  machine: { id: string; name: string };
  dataDir: string;
  log: { info(message: string): void; warn(message: string): void };
  env?: Record<string, string | undefined>;
  now?: () => Date;
  setGapMs?: number;
}

type SetRow = Pick<
  LegoSet,
  | 'id'
  | 'setNumber'
  | 'name'
  | 'status'
  | 'productImage'
  | 'legoUrl'
  | 'legoPriceHuf'
  | 'minifiguresStatus'
  // The LEGO theme (LT.THEME-FILTER): a details run files a set under Brickset's
  // theme only while it has none, so the user's own choice is never overwritten.
  | 'theme'
  // What the set shows now, to tell whether a price run found anything new
  // (priceRefreshWrites); read with the set, so it costs no extra read.
  | 'marketPrices'
>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A refresh's write to a set: those fields only, and the server's time as
 * updatedAt. The service account is not held to the rules, so it keeps to the
 * fields the sets update rule allows (and the name to the rule's cap).
 */
function setWrite(id: string, update: Partial<LegoSet>): RestWrite {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(update))
    if (v !== undefined && isSetUpdatableField(k)) fields[k] = v;
  if (typeof fields.name === 'string') fields.name = fields.name.slice(0, MAX_NAME);
  return {
    path: `sets/${id}`,
    fields,
    mask: Object.keys(fields),
    serverTime: ['updatedAt'],
    precondition: { exists: true },
  };
}

const firstLine = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 300);

/** Whether a claim's time lies in a run's own window (both ends included). */
function claimedWithin(
  claimedAt: string | undefined,
  run: Pick<MissedDaily, 'startedAt' | 'finishedAt'>
): boolean {
  const t = claimedAt ? Date.parse(claimedAt) : NaN;
  return t >= Date.parse(run.startedAt) && t <= Date.parse(run.finishedAt);
}

function readSaved(file: string): { lastRun: LastRun | null; missedDaily: MissedDaily | null } {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      lastRun?: LastRun;
      missedDaily?: MissedDaily;
    } | null;
    return { lastRun: saved?.lastRun ?? null, missedDaily: saved?.missedDaily ?? null };
  } catch {
    return { lastRun: null, missedDaily: null };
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
  const saved = readSaved(statusFile);
  let lastRun: LastRun | null = saved.lastRun;
  let missedDaily: MissedDaily | null = saved.missedDaily;
  // A catch-up is queued or running: the next check leaves it alone.
  let catchingUp = false;
  let account: RefreshStatus['account'] = null;
  // When the app-named account was last read from Firestore (ms), or null when
  // there is nothing to reuse. Only a found account is kept: "none yet" is asked
  // again, so a newly named one is seen as soon as it exists.
  let accountReadAt: number | null = null;
  // Bumped by setAccount, so a read that began before it cannot put the old account back.
  let accountEpoch = 0;
  let running: RefreshStatus['running'] = null;
  let queue: Promise<unknown> = Promise.resolve();

  /**
   * The account: the environment's (no read), else the one the app named. That
   * one is read from Firestore at most every ACCOUNT_CACHE_MS (LT.FIRESTORE-QUOTA.FIX-2:
   * the 4-minute heartbeat and the page's idle /status polls each read it, 360 (720 at the
   * old 2 minutes) and up to 1,440 reads a day of the free 50,000); `fresh` reads it again whatever the
   * cache holds. A failed read throws and leaves the cache as it was.
   */
  const loadAccount = async (fresh = false): Promise<RefreshStatus['account']> => {
    const fromEnv = env()[UID_VARIABLE]?.trim();
    if (fromEnv) {
      if (isValidDocId(fromEnv)) return (account = { uid: fromEnv, from: 'environment' });
      deps.log.warn(`${UID_VARIABLE} is not a Firebase user id; it is ignored`);
    }
    if (
      !fresh &&
      account?.from === 'app' &&
      accountReadAt !== null &&
      now().getTime() - accountReadAt < ACCOUNT_CACHE_MS
    )
      return account;
    const epoch = accountEpoch;
    const doc = await deps.store().get(ACCOUNT_DOC);
    const uid = doc?.data.uid;
    const loaded: RefreshStatus['account'] = isValidDocId(uid) ? { uid, from: 'app' } : null;
    // setAccount named another account while this read was out: that one stands.
    if (epoch !== accountEpoch) return account;
    accountReadAt = loaded ? now().getTime() : null;
    return (account = loaded);
  };

  const record = (run: LastRun) => {
    lastRun = run;
    try {
      writeJson(statusFile, { lastRun, ...(missedDaily ? { missedDaily } : {}) });
    } catch (e) {
      deps.log.warn(`${STATUS_FILE} could not be written (${firstLine(e)})`);
    }
  };

  /**
   * The account's sets and the shops it prices them from (the page's list,
   * src/hooks/usePriceSources.ts). `only` is the ids a request names
   * (LT.FIRESTORE-QUOTA.FIX-5): each is read by itself (one read per id, whether
   * or not it exists) instead of the whole list, which costs a read per set the
   * account has. The service account is not held to the rules, so a set read by
   * id is kept only when its userId is the account's; another user's set and an
   * id that is not there (or not an id) are skipped, in the order named.
   * Without `only` (the daily run, Refresh now) every set of the account is read.
   */
  const loadAccountData = async (
    uid: string,
    only?: ReadonlySet<string>
  ): Promise<{ sets: SetRow[]; sources: PriceSource[] }> => {
    const db = deps.store();
    let docs: RestDoc[];
    if (only) {
      const ids = [...only].filter((id) => isValidDocId(id));
      const read = await mapWithConcurrency(ids, SET_READS_AT_ONCE, (id) => db.get(`sets/${id}`));
      docs = read.filter((d): d is RestDoc => d !== null && d.data.userId === uid);
    } else {
      docs = await db.where('sets', { userId: uid });
    }
    const sets = docs
      .map(
        (d): SetRow => ({
          id: d.id,
          setNumber: d.data.setNumber as string,
          name: typeof d.data.name === 'string' ? d.data.name : '',
          // Anything but 'ordered' (purchased) is planned, as an old record with no status is.
          status: d.data.status === 'ordered' ? 'ordered' : 'planned',
          productImage: typeof d.data.productImage === 'string' ? d.data.productImage : null,
          legoUrl: typeof d.data.legoUrl === 'string' ? d.data.legoUrl : null,
          legoPriceHuf: typeof d.data.legoPriceHuf === 'number' ? d.data.legoPriceHuf : 0,
          minifiguresStatus: isRecord(d.data.minifiguresStatus)
            ? (d.data.minifiguresStatus as Record<string, MinifigureStatus>)
            : undefined,
          theme: typeof d.data.theme === 'string' ? d.data.theme : '',
          marketPrices: isRecord(d.data.marketPrices)
            ? (d.data.marketPrices as MarketPrices)
            : undefined,
        })
      )
      .filter((s) => typeof s.setNumber === 'string' && SET_NUMBER_RE.test(s.setNumber));
    const settings = await db.get(`userSettings/${uid}`);
    const stored = Array.isArray(settings?.data.priceSources)
      ? (settings.data.priceSources as PriceSource[])
      : null;
    return { sets, sources: shownPriceSources(stored) as PriceSource[] };
  };

  /**
   * Prices the sets a batch at a time and writes each set's results; the count
   * written. Every priced set gets its history row, but the set document itself
   * only when a price, shop, title, image or Clubcard offer differs from the one
   * it holds (priceRefreshWrites, LT.FIRESTORE-QUOTA.FIX-6): a run over sets
   * that did not change costs one write each and wakes no client. The run's
   * first priced set always carries the run's time, so the last-run readers
   * (the storage line, the price-drop marks) stay current. A set that is
   * deleted while the run is on is only noticed when its document is written;
   * an unchanged one gets its history row alone, which no rule or reader reaches
   * once the set is gone.
   */
  const priceSets = async (
    sets: SetRow[],
    sources: PriceSource[],
    signal?: AbortSignal,
    tally?: RunTally
  ) => {
    const db = deps.store();
    const runNow = now();
    const today = runNow.toISOString().split('T')[0];
    let priced = 0;
    let stamped = false;
    for (let i = 0; i < sets.length; i += CHUNK) {
      if (signal?.aborted) throw new StoppedError(priced);
      const chunk = sets.slice(i, i + CHUNK);
      const prices = await deps.prices([...new Set(chunk.map((s) => s.setNumber))], sources);
      // A stop closes the browser (service/pricesService.ts), so a batch that was on when it came has
      // read whatever the closed browser gave: nothing, and priceRefreshWrites would store that as the
      // sets' prices and a priceless history row. Nothing is written after the stop; the batch is read
      // again when the app opens.
      if (signal?.aborted) throw new StoppedError(priced);
      for (const set of chunk) {
        const marketPrices = prices[set.setNumber];
        if (!marketPrices) {
          // No answer for the set at all: a read that failed (LT.PHONE.LOOKUP-FEEDBACK).
          if (tally) tally.failed++;
          continue;
        }
        const { setUpdate, historyEntry } = priceRefreshWrites(
          set,
          marketPrices,
          sources,
          today,
          runNow.getTime(),
          undefined,
          { stamp: !stamped }
        );
        const writes: RestWrite[] = [
          ...(setUpdate ? [setWrite(set.id, setUpdate)] : []),
          {
            path: `sets/${set.id}/priceHistory/${newAutoId()}`,
            fields: historyEntry,
            serverTime: ['createdAt'],
            precondition: { exists: false },
          },
        ];
        // false: the set was deleted while the run was on
        if (await db.commit(writes)) {
          priced++;
          // Any set update carries the run's time (changed, or the stamp), so a set
          // lost to a deletion does not leave the run without it.
          if (setUpdate) stamped = true;
          if (tally) {
            // A shop that gave no price is absent from the answer (scrapeSourcesWithBrowser), so a set with
            // no quote at all is "nothing": the shops were read and none has it.
            const quotes = Object.values(marketPrices).filter((q) => isPriceQuote(q)).length;
            if (quotes > 0) tally.found++;
            else tally.nothing++;
            tally.quotes = (tally.quotes ?? 0) + quotes;
            tally.sources = (tally.sources ?? 0) + sources.length;
          }
        }
      }
      if (running) running = { ...running, done: Math.min(i + CHUNK, sets.length) };
    }
    return priced;
  };

  /**
   * Each set's details, minifigures and missing image, read and written as the
   * page's refresh does (App.tsx, src/lib/detailsRefresh.ts). It updates the
   * rows it writes, so a price step after it sees the new name and image. The
   * count written. A browser that does not start stops it at once: every later
   * page would fail the same way.
   */
  const detailSets = async (
    sets: SetRow[],
    signal?: AbortSignal,
    tally?: RunTally
  ): Promise<number> => {
    const reader = deps.details;
    if (!reader) throw new Error('This service does not read set details');
    const db = deps.store();
    const imaged = new Set(sets.filter((s) => s.productImage).map((s) => s.setNumber));
    let written = 0;
    for (const [i, set] of sets.entries()) {
      if (i > 0) await sleep(deps.setGapMs ?? SET_GAP_MS, undefined, { signal }).catch(() => {});
      if (signal?.aborted) throw new StoppedError(written);
      if (running) running = { ...running, done: i };
      let update: Partial<LegoSet> | null;
      try {
        const details = await reader.set(set.setNumber, wantsTheme(set));
        if (details?.image) imaged.add(set.setNumber);
        update = detailsRefreshWrites(set, details, now().getTime());
        if (update && wantsMinifigures(set, update.name ?? '')) {
          const figures = await reader.minifigures(set.setNumber).catch((e: unknown) => {
            if (isScraperUnavailable(e)) throw e;
            return [];
          });
          if (figures.length > 0) {
            update.minifigures = figures;
            update.minifiguresStatus = set.minifiguresStatus || {};
          }
        }
      } catch (e) {
        // The stop closed the browser under the read: that is the stop, not a set to warn about.
        if (signal?.aborted) throw new StoppedError(written);
        if (isScraperUnavailable(e)) throw e;
        deps.log.warn(
          `prices: the details of ${set.setNumber} could not be read (${firstLine(e)})`
        );
        if (tally) tally.failed++;
        continue;
      }
      if (!update) {
        // The pages were read and name nothing for the set (no answer, or one with no price at all).
        if (tally) tally.nothing++;
        continue;
      }
      // false: the set was deleted while the run was on
      if (await db.commit([setWrite(set.id, update)])) {
        written++;
        if (tally) tally.found++;
        if (update.name) set.name = update.name;
        if (update.productImage) set.productImage = update.productImage;
      }
    }
    if (running) running = { ...running, done: sets.length };

    const missing = [...new Set(sets.map((s) => s.setNumber))].filter((n) => !imaged.has(n));
    if (missing.length === 0) return written;
    if (signal?.aborted) throw new StoppedError(written);
    const found: Record<string, string> = {};
    try {
      await reader.images(missing, found);
    } catch (e) {
      if (isScraperUnavailable(e)) throw e;
      deps.log.warn(`prices: the missing images could not be read (${firstLine(e)})`);
    }
    for (const set of sets) {
      const image = imaged.has(set.setNumber) ? undefined : found[set.setNumber];
      if (image && (await db.commit([setWrite(set.id, { productImage: image })])))
        set.productImage = image;
    }
    return written;
  };

  /**
   * Takes the day's request: creates it as running, claims one a desktop app
   * made and nobody took yet, or makes a failed or abandoned one fresh (by
   * dailyRunAction's rules). 'done': some device ran today's; 'elsewhere':
   * another client is on it now.
   */
  const claimDaily = async (
    uid: string,
    day: string,
    setIds: string[],
    own?: Pick<MissedDaily, 'startedAt' | 'finishedAt'> | null
  ): Promise<'claimed' | 'done' | 'elsewhere'> => {
    const db = deps.store();
    const at = REFRESH_REQUESTS_COLLECTION + '/' + dailyRequestId(uid, day);
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = await db.get(at);
      const existing = doc?.data as RefreshRequest | undefined;
      const t = now();
      // The quota stopped this service's own run of the day: its request is still "running" (or
      // "failed"), because the write that would have ended it was refused too, and the kit's rule
      // waits 45 minutes from the claim before it lets a run take over. A claim made inside that
      // run's own window is ours, so it is taken over at once, on the version read.
      // The service's own stop (the tray's Exit) is the same: it releases the claim as cancelled, and
      // the app opening again must not wait out the kit's half hour for a run its own stop cut off.
      const ownLeftover =
        own &&
        existing &&
        (existing.status === 'running' ||
          existing.status === 'failed' ||
          existing.status === 'cancelled') &&
        claimedWithin(existing.claimedAt, own);
      const action = ownLeftover ? 'retry' : dailyRunAction(existing, t.getTime());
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

  /**
   * Claims a request a website made (refreshRequests/{id}) as the desktop
   * app's worker does in a transaction: one write on the version it read, so
   * only one device takes it. The request, or null when it is not this
   * account's to run now (taken, cancelled, stale, or not a request at all).
   */
  const claimRequest = async (uid: string, id: string): Promise<RefreshRequest | null> => {
    if (!isValidDocId(id)) return null;
    const db = deps.store();
    const at = `${REFRESH_REQUESTS_COLLECTION}/${id}`;
    const doc = await db.get(at);
    const request = doc?.data as RefreshRequest | undefined;
    const t = now();
    if (
      !doc ||
      !request ||
      request.userId !== uid ||
      !REFRESH_KINDS.includes(request.kind) ||
      !Array.isArray(request.setIds) ||
      !shouldClaim(request, t.getTime())
    )
      return null;
    const claim: RestWrite = {
      path: at,
      fields: { status: 'running', claimedAt: t.toISOString() },
      mask: ['status', 'claimedAt'],
      precondition: { version: doc.version },
    };
    return (await db.commit([claim])) ? request : null;
  };

  /**
   * Ends a claimed request, as the desktop app's worker does: done, or failed with the reason.
   * `stopped`: the service was stopped under it, which is no failure: it is released as cancelled
   * (the website's own word for "nobody ran it": it goes its own way, with no error to show, and
   * the day's request is taken again by the run after the stop, see claimDaily).
   */
  const finishRequest = async (
    id: string,
    error?: string,
    stopped = false,
    result?: RequestResult
  ) => {
    const fields: Record<string, unknown> = {
      status: stopped ? 'cancelled' : error ? 'failed' : 'done',
      finishedAt: now().toISOString(),
      ...(error && !stopped ? { error: error.slice(0, 300) } : {}),
      // What the run found, for the page to say (LT.PHONE.LOOKUP-FEEDBACK). Only the service writes it, on a
      // request it is finishing; nothing updates a finished request, so the rules need no entry for it.
      ...(result && !error && !stopped ? { result } : {}),
    };
    await deps.store().commit([
      {
        path: `${REFRESH_REQUESTS_COLLECTION}/${id}`,
        fields,
        mask: Object.keys(fields),
        precondition: { exists: true },
      },
    ]);
  };

  /**
   * One run, after the one before it (a refresh drives one browser). Rejects
   * when it failed. A website's request (`requestId`) is claimed only when its
   * turn comes, so a website waiting on a busy service gives up after 90 s and
   * uses its own path, as with a busy desktop app; one it could not claim ends
   * as skipped and is not recorded.
   */
  const run = (kind: RunKind, signal?: AbortSignal, requestId?: string): Promise<LastRun> => {
    const next = queue.then(async (): Promise<LastRun> => {
      const startedAt = now().toISOString();
      let shown = kind;
      const base = () => ({
        kind: shown,
        startedAt,
        machine: deps.machine.name,
        sets: 0,
        priced: 0,
      });
      // A daily run's day is known from the start (not only once the account has been read), so a
      // run the quota stops before anything else still names the day it has to make up.
      let day: string | undefined = kind === 'daily' ? quotaDay(now()) : undefined;
      let uid: string | undefined;
      // The request this run took and must finish.
      let claimed: string | null = null;
      if (!requestId) running = { kind, done: 0, total: 0 };
      try {
        // A run writes to the account, and costs thousands of reads anyway: ask afresh.
        const acct = await loadAccount(true);
        if (!acct) throw new Error(NO_ACCOUNT);
        uid = acct.uid;
        let what: RefreshKind = 'prices';
        let only: Set<string> | null = null;
        if (requestId) {
          const request = await claimRequest(uid, requestId);
          if (!request)
            return {
              ...base(),
              finishedAt: now().toISOString(),
              outcome: 'skipped',
              note: NOT_CLAIMED,
            };
          claimed = requestId;
          what = request.kind;
          only = new Set(request.setIds);
          // A request with the day's fixed id (another PC's service, or an old desktop app's) is the day's run.
          const daily = dailyRequestId(uid, '');
          if (requestId.startsWith(daily)) {
            shown = 'daily';
            day = requestId.slice(daily.length);
          }
          running = { kind: shown, done: 0, total: 0 };
        }
        // A request reads only the sets it names (FIX-5); the daily run and Refresh now read all.
        const account = await loadAccountData(uid, only ?? undefined);
        const sets = account.sets;
        // A purchased set's market price is not read (needsPriceRefresh): a run that
        // prices counts only the sets it prices, so they show as neither failed nor
        // skipped. Details are not part of that rule and still cover every named set.
        const priceable = setsToPrice(sets);
        const pricing = what !== 'details';
        running = {
          kind: shown,
          done: 0,
          total: what === 'prices' ? priceable.length : sets.length,
        };
        if (kind === 'daily') {
          day = quotaDay(now());
          const claim = await claimDaily(
            uid,
            day,
            priceable.map((s) => s.id),
            missedDaily?.day === day ? missedDaily : null
          );
          if (claim !== 'claimed') {
            const note =
              claim === 'done'
                ? "Today's refresh was already done"
                : "A desktop app is running today's refresh";
            deps.log.info(`prices: ${note.toLowerCase()}; nothing to do here`);
            // Someone else has the day: nothing is left here to make up.
            missedDaily = null;
            const skipped: LastRun = {
              ...base(),
              day,
              finishedAt: now().toISOString(),
              outcome: 'skipped',
              note,
            };
            record(skipped);
            return skipped;
          }
          claimed = dailyRequestId(uid, day);
        }
        let written = 0;
        const counted = pricing ? priceable.length : sets.length;
        // What the run found, per set, for a website request's `result` (LT.PHONE.LOOKUP-FEEDBACK). A card's lookup
        // is `details` or `prices`; an `all` run (Update All) is two steps over different sets, so it keeps none.
        const tally: RunTally = { found: 0, nothing: 0, failed: 0 };
        const tallied = requestId && what !== 'all' ? tally : undefined;
        if (what !== 'prices') written = await detailSets(sets, signal, tallied);
        if (pricing) {
          // After the details of an 'all' request the count starts again for the sets priced.
          if (what === 'all') running = { kind: shown, done: 0, total: priceable.length };
          written = await priceSets(priceable, account.sources, signal, tallied);
        }
        if (claimed)
          await finishRequest(
            claimed,
            undefined,
            false,
            tallied ? { sets: sets.length, ...tally } : undefined
          );
        const done: LastRun = {
          ...base(),
          ...(day ? { day } : {}),
          finishedAt: now().toISOString(),
          outcome: 'done',
          sets: counted,
          priced: written,
        };
        deps.log.info(`prices: ${shown} refresh done, ${written} of ${counted} sets written`);
        if (shown === 'daily') missedDaily = null;
        record(done);
        return done;
      } catch (e) {
        // The service was stopped under the run (the tray's Exit): whatever the browser closing under
        // a read threw, it is the stop that ended the run, not a failure. The quota's own end of a run
        // stays the quota's (below).
        const stopped = signal?.aborted === true && !isFirestoreQuotaError(e);
        const why = isScraperUnavailable(e) ? e.message : firstLine(e);
        if (claimed) await finishRequest(claimed, why, stopped).catch(() => {});
        const finishedAt = now().toISOString();
        // The quota ran out under a daily run: it is made up once, after the reset. A stop is made up
        // as soon as the service runs again (the host starts the day's job again at once, and
        // catchUpDaily is the second way to it). Any other end of a daily run (it failed for another
        // reason, which the kit's or the desktop's retry rules handle) leaves nothing to make up here.
        if (shown === 'daily')
          missedDaily =
            isFirestoreQuotaError(e) && day
              ? { day, until: e.until.toISOString(), startedAt, finishedAt }
              : stopped && day
                ? { day, until: finishedAt, startedAt, finishedAt }
                : null;
        if (stopped) {
          const sets = running?.total ?? 0;
          const written = e instanceof StoppedError ? e.written : 0;
          deps.log.info(
            `prices: the ${shown} refresh was stopped with the service (${running?.done ?? 0} of ${sets} sets read, ${written} written)`
          );
          record({
            ...base(),
            ...(day ? { day } : {}),
            finishedAt,
            outcome: 'stopped',
            sets,
            priced: written,
            note: `${STOPPED} (${running?.done ?? 0} of ${sets} sets read)`,
          });
          throw e instanceof Error ? e : new Error(why);
        }
        // The quota's refusal is one line in the log, said when the memory changed, not again for every run it stops.
        if (!isFirestoreQuotaError(e)) deps.log.warn(`prices: the ${shown} refresh failed: ${why}`);
        record({
          ...base(),
          ...(day ? { day } : {}),
          finishedAt,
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

  /** The day's run the quota stopped is due: the reset has passed, it is still that day, and nothing is on. */
  const catchUpDue = (): boolean => {
    if (catchingUp || running || !missedDaily) return false;
    if (deps.quota?.out()) return false;
    const t = now();
    return missedDaily.day === quotaDay(t) && t.getTime() >= Date.parse(missedDaily.until);
  };

  return {
    /** The 04:00 run (the kit claims its slot through the lease first). */
    runDaily: (signal?: AbortSignal) => run('daily', signal),
    /**
     * Runs the daily refresh once more when the quota stopped it earlier today and is back
     * (LT.FIRESTORE-QUOTA.FIX-8). The kit's host marks the day done before it runs the job and
     * never tries a failed one again, so this is the service's own check, made often because it
     * reads nothing from Firestore: only memory. It runs the same daily path, so it claims the
     * day's request first and a desktop app that ran the day meanwhile is not run twice. Resolves
     * with the run, or null when nothing was due (or the run failed: the failure is recorded as any other's).
     */
    catchUpDaily(signal?: AbortSignal): Promise<LastRun | null> {
      if (!catchUpDue()) return Promise.resolve(null);
      catchingUp = true;
      deps.log.info("prices: the quota is back; making up today's refresh");
      return run('daily', signal)
        .catch(() => null)
        .finally(() => {
          catchingUp = false;
        });
    },
    /** A refresh the website asked for (refreshRequests/{id}), claimed when its turn comes. */
    runRequest: (id: string, signal?: AbortSignal) => run('request', signal, id),
    /** The account to refresh: the environment's, else the one the app named (read at most every ACCOUNT_CACHE_MS). */
    account: () => loadAccount(),
    /** "Refresh now": starts a run unless one is on; the page follows it through status(). */
    refreshNow(signal?: AbortSignal): { started: boolean } {
      if (running) return { started: false };
      void run('manual', signal).catch(() => {});
      return { started: true };
    },
    async status(): Promise<RefreshStatus> {
      if (!running) await loadAccount().catch(() => {});
      const quota = deps.quota?.out() ?? null;
      return {
        machine: deps.machine.name,
        dailyAt: DAILY_AT,
        account,
        running,
        lastRun,
        quota: quota ? { until: quota.until.toISOString(), text: quota.text } : null,
        // Only while it is still that day's to make up.
        missedDaily:
          missedDaily && missedDaily.day === quotaDay(now())
            ? { day: missedDaily.day, until: missedDaily.until }
            : null,
        ...(deps.reads ? { reads: deps.reads() } : {}),
      };
    },
    /**
     * The account the Chrome app is signed in to: taken when none is set yet,
     * or with `replace`. Refused while the environment names one.
     */
    async setAccount(uid: string, replace = false): Promise<'set' | 'kept' | 'environment'> {
      // Decided on what Firestore holds now, not on a copy up to 30 minutes old.
      const current = await loadAccount(true);
      if (current?.from === 'environment') return current.uid === uid ? 'kept' : 'environment';
      if (current && (current.uid === uid || !replace)) return 'kept';
      await deps.store().commit([
        {
          path: ACCOUNT_DOC,
          fields: { uid, setAt: now().toISOString(), setOn: deps.machine.name },
        },
      ]);
      // The new account takes effect at once; the next look reads it back.
      accountEpoch++;
      accountReadAt = null;
      account = { uid, from: 'app' };
      deps.log.info('prices: the Chrome app named the account to refresh');
      return 'set';
    },
  };
}

export type RefreshJob = ReturnType<typeof createRefreshJob>;
