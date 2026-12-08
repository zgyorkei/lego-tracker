// The lt-lookup service's start (service/lookup.mjs is the module the
// desktop-kit service host imports): the website's set lookup, price and
// teaching routes answered on this PC with the kit scraper, so the Chrome app
// reads LEGO.com, Brickset and the shops with a real browser instead of
// asking Gemini, and teaches a shop.
//
// The same registerApiRoutes as the website (and as the retired Electron
// app's local server), with the scraper injected and no rate limits
// (loopback, one person). Only these routes are reachable, at
// http://127.0.0.1:47380/services/lt-lookup/...:
//   GET  /api/lego/:setNumber         details, LEGO.com price, image
//   GET  /api/minifigures/:setNumber  a set's or a series' minifigures
//   POST /api/batch-images            { setNumbers }: images for sets without one
//   POST /api/prices/:setNumber       { sources }: one set's market prices
//   POST /api/prices-batch            { setNumbers, sources }: many sets' prices
//   POST /api/teach-source            { source, setNumbers }: a recipe from Gemini, tested
//   GET  /teach                       { gemini }: whether teaching has a key here
// Everything else goes back to the host, which answers 404.
//
// Teaching asks Gemini with GEMINI_API_KEY from the service's environment (a
// variable the user sets on this PC, read when a request comes); no key store.
// Without it the teach route says so before any browser opens.

import express from 'express';
import path from 'node:path';
import type http from 'node:http';
import type { ServiceContext } from 'desktop-kit/service';
import type { AlzaMemory } from '../lib/alza.js';
import { ALZA_MEMORY_FILE, createFileAlzaMemory } from '../lib/alzaFileMemory.js';
import { registerApiRoutes, type PriceScraper } from '../lib/server-api.js';
import { createKitPriceScraper } from './kitScraper';

export const SERVICE = 'lt-lookup';

export const GEMINI_KEY_NOTE =
  'Teaching needs a Gemini key: set the GEMINI_API_KEY environment variable on this PC and restart the local service.';

const TEACH_ROUTE = /^\/api\/teach-source$/;

const ROUTES: { method: string; path: RegExp }[] = [
  { method: 'GET', path: /^\/api\/lego\/[^/]+$/ },
  { method: 'GET', path: /^\/api\/minifigures\/[^/]+$/ },
  { method: 'POST', path: /^\/api\/batch-images$/ },
  { method: 'POST', path: /^\/api\/prices\/[^/]+$/ },
  { method: 'POST', path: /^\/api\/prices-batch$/ },
  { method: 'POST', path: TEACH_ROUTE },
];

/** Whether a request is one of the lookup routes (exported for the tests). */
export function isLookupRoute(method: string | undefined, url: string | undefined): boolean {
  const { pathname } = new URL(url ?? '/', 'http://127.0.0.1');
  return ROUTES.some((r) => r.method === method && r.path.test(pathname));
}

/** Whether the environment has a Gemini key; the key itself never leaves it. */
export function geminiKeySet(env: NodeJS.ProcessEnv = process.env): boolean {
  const key = env.GEMINI_API_KEY;
  return !!key && key !== 'MY_GEMINI_API_KEY';
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

/** The service's request handler over a scraper (exported for the tests). */
export function lookupRoutes(
  scraper: PriceScraper,
  env: NodeJS.ProcessEnv = process.env,
  options: { alzaMemory?: AlzaMemory } = {}
) {
  const app = express();
  app.disable('x-powered-by');
  registerApiRoutes(app, {
    scraper,
    ...(options.alzaMemory ? { alzaMemory: options.alzaMemory } : {}),
    rateLimit: false,
    webSession: false,
    geminiKeyHint:
      'Check that GEMINI_API_KEY is set to a working Gemini key on this PC, then restart the local service.',
  });
  return (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    next: (err?: unknown) => void
  ): void => {
    const { pathname } = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && pathname === '/teach') {
      sendJson(res, 200, { gemini: geminiKeySet(env) });
      return;
    }
    if (!isLookupRoute(req.method, req.url)) {
      next();
      return;
    }
    if (TEACH_ROUTE.test(pathname) && !geminiKeySet(env)) {
      req.resume();
      sendJson(res, 503, { error: GEMINI_KEY_NOTE, geminiKeyMissing: true });
      return;
    }
    app(req as express.Request, res as express.Response, next);
  };
}

export function startLookup(ctx: ServiceContext) {
  const scraper = createKitPriceScraper({
    dataDir: ctx.dataDir,
    warn: (line) => ctx.log.warn(line),
  });
  if (!geminiKeySet()) ctx.log.info(GEMINI_KEY_NOTE);
  // The alza.hu product pages found per set, in this service's own data folder (lt-prices keeps its own).
  const alzaMemory = createFileAlzaMemory(path.join(ctx.dataDir, ALZA_MEMORY_FILE), (m) =>
    ctx.log.warn(m)
  );
  return {
    stop: () => scraper.close(),
    http: lookupRoutes(scraper, process.env, { alzaMemory }),
  };
}
