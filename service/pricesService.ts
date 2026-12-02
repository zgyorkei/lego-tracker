// The lt-prices service's start (service/prices.mjs is the module the
// desktop-kit service host imports): Firestore through the app's lease, the kit
// scraper, the 04:00 run, the website's refresh requests (service/worker.ts)
// and the routes the Chrome app calls.
//
// Routes, at http://127.0.0.1:47380/services/lt-prices/ (the host answers 503
// while the service is not running here, so only the lease holder answers):
//   GET  /status   the last refresh, which machine ran it, one running now
//   POST /refresh  start a refresh now (202), or 409 while one runs
//   POST /account  { uid, replace? }: the account the Chrome app is signed in to

import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import {
  isFirestoreLease,
  parseSettings,
  serviceAccountToken,
  settingsFile,
  type ServiceContext,
} from 'desktop-kit/service';
import {
  batchMarketPrices,
  minifiguresViaBrowser,
  scrapeSetImages,
  setDetailsViaBrowser,
  type HtmlFetcher,
} from '../lib/server-api.js';
import { isValidDocId } from '../lib/data/ids.js';
import type { MarketPrices } from '../src/types';
import { createFirestoreRest, type FirestoreRest } from './firestoreRest';
import { createKitPriceScraper } from './kitScraper';
import { createRefreshJob, DAILY_AT, type RefreshJob } from './refresh';
import { startRequestWorker } from './worker';

export const APP = 'lego-tracker';
export const SERVICE = 'lt-prices';
const MAX_BODY = 4 * 1024;

export const NOT_SET_UP =
  "Firestore is not set up for lego-tracker in this PC's service: add the app to the shared lease (desktop-kit-service lease app lego-tracker ...)";

/**
 * The app's project in the shared lease's settings, or null (the lease is solo
 * or none, or the app is not in it). Read only, from the host's own folder
 * (a service's dataDir is <home>/data/<name>).
 */
export function leaseFirestore(home: string) {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(settingsFile(home), 'utf8'));
  } catch {
    return null;
  }
  const settings = parseSettings(raw);
  if (!isFirestoreLease(settings.lease)) return null;
  return settings.lease.firestore.apps[APP] ?? null;
}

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
        sendJson(res, 502, { error: e instanceof Error ? e.message.slice(0, 300) : 'failed' });
      else res.end();
    });
  };
}

export function startPrices(ctx: ServiceContext) {
  const project = leaseFirestore(path.resolve(ctx.dataDir, '..', '..'));
  let store: FirestoreRest | null = null;
  const storeOf = (): FirestoreRest => {
    if (!project) throw new Error(NOT_SET_UP);
    // The lease's own service account: its key file stays in the kit's profile and only the kit reads it.
    store ??= createFirestoreRest({
      projectId: project.projectId,
      databaseId: project.databaseId,
      token: serviceAccountToken(project.keyFile),
    });
    return store;
  };
  if (!project) ctx.log.warn(NOT_SET_UP);

  const scraper = createKitPriceScraper({
    dataDir: ctx.dataDir,
    warn: (line) => ctx.log.warn(line),
  });
  const browserHtml: HtmlFetcher = (url) => scraper.fetchPageHtml(url);
  const job = createRefreshJob({
    store: storeOf,
    prices: async (setNumbers, sources) =>
      (await batchMarketPrices(setNumbers, sources, { scraper })) as Record<string, MarketPrices>,
    details: {
      set: (setNumber) => setDetailsViaBrowser(setNumber, false, browserHtml),
      minifigures: (setNumber) => minifiguresViaBrowser(setNumber, browserHtml),
      images: async (setNumbers, found) => {
        await scrapeSetImages(setNumbers, browserHtml, found);
      },
    },
    machine: ctx.machine,
    dataDir: ctx.dataDir,
    log: ctx.log,
  });

  ctx.daily(DAILY_AT, (signal) => job.runDaily(signal), { name: 'prices' });
  // The heartbeat makes websites hand their refreshes here, so only with a project to serve them from.
  if (project) startRequestWorker({ store: storeOf, job, log: ctx.log, signal: ctx.signal });

  return {
    stop: () => scraper.close(),
    http: pricesRoutes(job, ctx.signal),
  };
}
