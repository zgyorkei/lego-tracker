// The lt-prices service's start (service/prices.mjs is the module the
// desktop-kit service host imports): Firestore through the user's key file
// variable or the app's lease, the kit scraper, the 04:00 run, the website's
// refresh requests (service/worker.ts) and the routes the Chrome app calls.
//
// Firestore is found as lt-backup finds it (service/firestoreTarget.ts):
// BRICK_TRACKER_FIRESTORE_KEY_FILE (the key file's path; its project_id is the
// project) with BRICK_TRACKER_FIRESTORE_DATABASE (the named database's id), else
// the shared lease's entry for the app. The variables work on any lease setting,
// so a PC on lease solo needs only them. Nothing else here needs the lease's
// Firestore form: in solo the host's own claim is local (desktop-kit's soloLease)
// and the day's request claim (service/refresh.ts) is a Firestore document of
// the account, which the key's service account writes like any other.
//
// Routes, at http://127.0.0.1:47380/services/lt-prices/ (the host answers 503
// while the service is not running here, so only the lease holder answers):
//   GET  /status   the last refresh, which machine ran it, one running now
//   POST /refresh  start a refresh now (202), or 409 while one runs
//   POST /account  { uid, replace? }: the account the Chrome app is signed in to

import path from 'node:path';
import type http from 'node:http';
import type { ServiceContext } from 'desktop-kit/service';
import { ALZA_MEMORY_FILE, createFileAlzaMemory } from '../lib/alzaFileMemory.js';
import {
  batchMarketPrices,
  minifiguresViaBrowser,
  scrapeSetImages,
  setDetailsViaBrowser,
  type HtmlFetcher,
} from '../lib/server-api.js';
import { isValidDocId } from '../lib/data/ids.js';
import { createQuotaMemory, type QuotaMemory } from '../src/lib/quotaReset';
import type { MarketPrices } from '../src/types';
import { createFirestoreRest, type FirestoreRest } from './firestoreRest';
import { createReadMeter, type ReadMeter } from './readMeter';
import {
  DATABASE_VARIABLE,
  KEY_VARIABLE,
  resolveFirestoreTarget,
  type Env,
  type FirestoreTarget,
  type TargetMessages,
  type TargetTokenOptions,
} from './firestoreTarget';
import { createKitPriceScraper } from './kitScraper';
import { createRefreshJob, DAILY_AT, type RefreshJob } from './refresh';
import { startRequestWorker } from './worker';

export const APP = 'lego-tracker';
export const SERVICE = 'lt-prices';
const MAX_BODY = 4 * 1024;

/** Neither route is set: no key file variable, and the shared lease has no entry for the app (or is solo or none). */
export const NOT_SET_UP = `Firestore is not set up for lego-tracker in this PC's service: set ${KEY_VARIABLE} to the path of the service account key file (and ${DATABASE_VARIABLE} to the named database's id), or add the app to the shared lease (desktop-kit-service lease app add lego-tracker <key.json> [--database <id>])`;
/** The variable is set, but there is nothing to read Firestore with: no file, or a key without a project. */
export const KEY_UNUSABLE = `${KEY_VARIABLE} is set, but it does not name a service account key file with a project_id (and the lease has no entry for lego-tracker): no prices are refreshed`;
/** The key file variable is used, the lease names no database and none is set here: "(default)" is read. */
export const DEFAULT_DATABASE_WARNING = `${KEY_VARIABLE} is used and the lease names no Firestore database for lego-tracker, so the price refresh reads the (default) database. If Brick Tracker keeps its data in a named database, set ${DATABASE_VARIABLE} to its id (the website's VITE_FIREBASE_DATABASE_ID)`;
/** The database variable is set to something that is not a database id: refused, so the wrong database is never read. */
export const DATABASE_UNUSABLE = `${DATABASE_VARIABLE} is set, but it is not a Firestore database id ("(default)" or a name of lower case letters, digits and '-'): no prices are refreshed`;

/** What the price refresh says when there is no way to Firestore. */
export const PRICES_MESSAGES: TargetMessages = {
  notSetUp: NOT_SET_UP,
  keyUnusable: KEY_UNUSABLE,
  defaultDatabase: DEFAULT_DATABASE_WARNING,
  databaseUnusable: DATABASE_UNUSABLE,
};

/** The app's Firestore for the price refresh, or null (and a warning in words) when there is no way to it. */
export const pricesFirestore = (
  ctx: Pick<ServiceContext, 'app' | 'dataDir'>,
  env: Env = process.env,
  warn: (message: string) => void = () => {},
  tokenOptions: TargetTokenOptions = {}
): FirestoreTarget | null => resolveFirestoreTarget(ctx, PRICES_MESSAGES, env, warn, tokenOptions);

/**
 * The REST store over a found target (the kit signs in; only its tokens come here).
 * `quota` is the service's memory of the free quota being used up: while it is out
 * the store sends nothing.
 */
export const openPricesStore = (
  target: FirestoreTarget,
  fetchImpl?: typeof fetch,
  quota?: QuotaMemory,
  meter?: ReadMeter
): FirestoreRest =>
  createFirestoreRest({
    projectId: target.projectId,
    databaseId: target.databaseId,
    token: target.token,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
    ...(quota ? { quota } : {}),
    ...(meter
      ? { onRead: (collection: string, documents: number) => meter.add(collection, documents) }
      : {}),
  });

/**
 * How often the service looks whether the quota is back and a stopped daily run is due
 * (LT.FIRESTORE-QUOTA.FIX-8). It reads nothing from Firestore: the check is the quota
 * memory and the saved last run, so it costs nothing while the quota is out and is why
 * it is its own timer, not the host's `every()` (on a leased service each of those is
 * claimed through the lease, which reads and writes Firestore, and fails just then).
 */
export const CATCH_UP_CHECK_MS = 60_000;

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

function readBody(req: http.IncomingMessage): Promise<{ uid?: unknown; replace?: unknown } | null> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
    });
    req.on('end', () => {
      if (size > MAX_BODY) {
        reject(new Error('too large'));
        return;
      }
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new Error('not JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** The service's routes over the job (exported for the tests). */
export function pricesRoutes(job: RefreshJob, signal?: AbortSignal) {
  return (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    next: (err?: unknown) => void
  ): void => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const route = `${req.method} ${url.pathname}`;
    const answer = async () => {
      if (route === 'GET /' || route === 'GET /status') {
        sendJson(res, 200, await job.status());
        return;
      }
      if (route === 'POST /refresh') {
        const { started } = job.refreshNow(signal);
        sendJson(res, started ? 202 : 409, { started, status: await job.status() });
        return;
      }
      if (route === 'POST /account') {
        let body: Awaited<ReturnType<typeof readBody>>;
        try {
          body = await readBody(req);
        } catch {
          sendJson(res, 400, { error: 'The body is not a small JSON object' });
          return;
        }
        const uid = body?.uid;
        if (!isValidDocId(uid)) {
          sendJson(res, 400, { error: 'uid is not a Firebase user id' });
          return;
        }
        const outcome = await job.setAccount(uid, body?.replace === true);
        sendJson(res, outcome === 'environment' ? 409 : 200, { outcome });
        return;
      }
      next();
    };
    answer().catch((e) => {
      // A Firestore or set-up problem in words; never a token (firestoreRest leaves it out).
      if (!res.headersSent)
        sendJson(res, 502, { error: e instanceof Error ? e.message.slice(0, 500) : 'failed' });
      else res.end();
    });
  };
}

/**
 * The service. `env` is where the key file and database variables (and
 * BRICK_TRACKER_UID) are read; `fetchImpl` is for the tests' stub of Google and
 * Firestore (the host passes neither).
 */
export function startPrices(ctx: ServiceContext, env: Env = process.env, fetchImpl?: typeof fetch) {
  // What went wrong, in words, when there is no way to Firestore: each run says it, never a token.
  let problem = NOT_SET_UP;
  const target = pricesFirestore(
    ctx,
    env,
    (m) => {
      problem = m;
      ctx.log.warn(m);
    },
    fetchImpl ? { fetch: fetchImpl } : {}
  );
  // What this service reads, by collection, since the last reset: said when the quota runs out, so the
  // log shows how much of the day's free reads were this service's (the console is the only other place).
  const meter = createReadMeter();
  // The free quota being used up: one memory for the store, the worker and the job, said once in the
  // log and in the status line when it changes (the host shows the line beside the service).
  const quota = createQuotaMemory({
    onChange: (state) => {
      if (state) {
        ctx.log.warn(`prices: ${state.text}; nothing is read or written until then`);
        ctx.log.info(`prices: ${meter.line()}`);
        ctx.status(state.text);
      } else {
        ctx.log.info('prices: the Firebase quota is back');
        ctx.status();
      }
    },
  });
  let store: FirestoreRest | null = null;
  const storeOf = (): FirestoreRest => {
    if (!target) throw new Error(problem);
    // The key file's or the lease's service account: only the kit reads the key file, to sign in.
    store ??= openPricesStore(target, fetchImpl, quota, meter);
    return store;
  };

  const scraper = createKitPriceScraper({
    dataDir: ctx.dataDir,
    warn: (line) => ctx.log.warn(line),
  });
  const browserHtml: HtmlFetcher = (url) => scraper.fetchPageHtml(url);
  // The alza.hu product pages found per set, kept in this service's own data folder so a restart
  // (and the 04:00 run after it) goes straight to each set's page instead of walking the listing.
  const alzaMemory = createFileAlzaMemory(path.join(ctx.dataDir, ALZA_MEMORY_FILE), (m) =>
    ctx.log.warn(m)
  );
  const job = createRefreshJob({
    store: storeOf,
    quota,
    reads: meter.tally,
    prices: async (setNumbers, sources) =>
      (await batchMarketPrices(setNumbers, sources, { scraper, alzaMemory })) as Record<
        string,
        MarketPrices
      >,
    details: {
      set: (setNumber, needTheme) => setDetailsViaBrowser(setNumber, false, browserHtml, needTheme),
      minifigures: (setNumber) => minifiguresViaBrowser(setNumber, browserHtml),
      images: async (setNumbers, found) => {
        await scrapeSetImages(setNumbers, browserHtml, found);
      },
    },
    machine: ctx.machine,
    dataDir: ctx.dataDir,
    log: ctx.log,
    env,
  });

  ctx.daily(DAILY_AT, (signal) => job.runDaily(signal), { name: 'prices' });
  // The heartbeat makes websites hand their refreshes here, so only with a project to serve them from.
  if (target) startRequestWorker({ store: storeOf, job, log: ctx.log, signal: ctx.signal, quota });

  // The host marks the day's 04:00 run done before it runs it and never tries a failed one again, so
  // a run the quota stopped is made up once here, after the reset (still claiming the day's request,
  // so a desktop app that ran it meanwhile is not run again). Its own timer, see CATCH_UP_CHECK_MS.
  // One thing it does not honour is the tray's Pause, which holds the host's timed jobs.
  const catchUpTimer = setInterval(() => {
    if (ctx.signal.aborted) return;
    // Lets the memory expire (and the status line clear) once the time has passed, run or not.
    quota.out();
    void job.catchUpDaily(ctx.signal);
  }, CATCH_UP_CHECK_MS);
  catchUpTimer.unref();
  ctx.signal.addEventListener('abort', () => clearInterval(catchUpTimer), { once: true });

  return {
    stop: () => {
      clearInterval(catchUpTimer);
      return scraper.close();
    },
    http: pricesRoutes(job, ctx.signal),
  };
}
