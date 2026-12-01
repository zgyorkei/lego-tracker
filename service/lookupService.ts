// The lt-lookup service's start (service/lookup.mjs is the module the
// desktop-kit service host imports): the website's set lookup and price routes
// answered on this PC with the kit scraper, so the Chrome app reads LEGO.com,
// Brickset and the shops with a real browser instead of asking Gemini.
//
// The same registerApiRoutes as the website and the desktop app's local
// server (desktop/src/localServer.ts), with the scraper injected and no rate
// limits (loopback, one person). Only these routes are reachable, at
// http://127.0.0.1:47380/services/lt-lookup/...:
//   GET  /api/lego/:setNumber         details, LEGO.com price, image
//   GET  /api/minifigures/:setNumber  a set's or a series' minifigures
//   POST /api/batch-images            { setNumbers }: images for sets without one
//   POST /api/prices/:setNumber       { sources }: one set's market prices
//   POST /api/prices-batch            { setNumbers, sources }: many sets' prices
// Everything else goes back to the host, which answers 404.

import express from 'express';
import type http from 'node:http';
import type { ServiceContext } from 'desktop-kit/service';
import { registerApiRoutes, type PriceScraper } from '../lib/server-api.js';
import { createKitPriceScraper } from './kitScraper';

export const SERVICE = 'lt-lookup';

const ROUTES: { method: string; path: RegExp }[] = [
  { method: 'GET', path: /^\/api\/lego\/[^/]+$/ },
  { method: 'GET', path: /^\/api\/minifigures\/[^/]+$/ },
  { method: 'POST', path: /^\/api\/batch-images$/ },
  { method: 'POST', path: /^\/api\/prices\/[^/]+$/ },
  { method: 'POST', path: /^\/api\/prices-batch$/ },
];

/** Whether a request is one of the lookup routes (exported for the tests). */
export function isLookupRoute(method: string | undefined, url: string | undefined): boolean {
  const { pathname } = new URL(url ?? '/', 'http://127.0.0.1');
  return ROUTES.some((r) => r.method === method && r.path.test(pathname));
}

/** The service's request handler over a scraper (exported for the tests). */
export function lookupRoutes(scraper: PriceScraper) {
  const app = express();
  app.disable('x-powered-by');
  registerApiRoutes(app, { scraper, rateLimit: false, webSession: false });
  return (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    next: (err?: unknown) => void
  ): void => {
    if (!isLookupRoute(req.method, req.url)) {
      next();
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
  return {
    stop: () => scraper.close(),
    http: lookupRoutes(scraper),
  };
}
