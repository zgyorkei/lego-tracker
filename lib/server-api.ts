import type { Express, Request, Response, NextFunction } from 'express';
import express from 'express';
import axios from 'axios';
import * as cheerio from 'cheerio';
import dns from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GoogleGenAI } from '@google/genai';
import type { PriceQuote } from './priceQuote.js';
import { lookupKocka } from './kocka.js';
import { lookupKockaAruhaz } from './kockaaruhaz.js';
import { createTesco } from './tesco.js';
import { createAlza, type AlzaMemory, type AlzaPrice } from './alza.js';
import { builtInLookupOf, type BuiltInLookup } from './priceSources.js';
import { SET_NUMBER_RE } from './setNumber.js';
import { canonicalTheme } from './themes.js';
import { commitFromEnv } from './buildInfo.js';
import { combineSources } from './minifigCodes.js';
import { readMinifigSources, type TextGetter } from './minifigSources.js';
import {
  LAST_CHANCE_TTL_MS,
  LAST_CHANCE_USER_AGENT,
  LastChanceRefused,
  createLastChanceCache,
  readLastChance,
  type LastChanceFetcher,
} from './lastChance.js';
import type { RecipeTestResult, ScrapeRecipe } from './scrapeRecipe.js';
import { MAX_TEACH_SAMPLES, teachSource } from './teachSource.js';
import { isScraperUnavailable, SCRAPER_UNAVAILABLE_STATUS } from './scraperErrors.js';
import {
  SESSION_COOKIE,
  checkIdToken,
  clearedSessionCookie,
  decodeJwtPayload,
  googleErrorCode,
  googleRefusalMessage,
  grantsDrive,
  isSameSiteCall,
  readCookie,
  seal,
  sessionConfig,
  sessionCookie,
  unseal,
  type GoogleIdentity,
  type SessionConfig,
  type WebSession,
} from './session.js';

// ---------------------------------------------------------------------------
// Shared backend logic for both the local dev server (server.ts) and the
// Vercel serverless entry point (api/index.ts). Keeping a single source of
// truth here prevents the two from drifting apart (previously the Vercel copy
// was missing the batch-images, prices-batch and proxy-image endpoints, and
// shipped weaker scraping/fallback logic).
// ---------------------------------------------------------------------------

export const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timeout after ${ms}ms`)), ms);
  });
  // clearTimeout in finally: without it the pending timer keeps the event loop
  // alive for the full duration even when the wrapped promise settled early.
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Default Gemini model fallback chain, ordered from cheapest/fastest to most
// capable, with preview models last.
export const DEFAULT_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-2.5-pro',
];

// Hosts the image proxy is permitted to fetch from. Prevents the proxy from
// being abused as an SSRF gateway to internal/cloud-metadata endpoints.
const ALLOWED_IMAGE_HOST_SUFFIXES = [
  'lego.com',
  'legocdn.com',
  'brickset.com',
  'bricklink.com',
  'rebrickable.com',
];

// Reject IP literals that point at private/loopback/link-local ranges (incl. the
// 169.254.169.254 cloud metadata endpoint). Hostname allowlisting already blocks
// most SSRF, but bare-IP URLs would otherwise slip through.
export function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '[::1]' || h === '::1') return true;
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true; // link-local / metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export function isAllowedImageUrl(parsed: URL): boolean {
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (isBlockedHost(parsed.hostname)) return false;
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_IMAGE_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith('.' + suffix)
  );
}

// Same private-range test as isBlockedHost, but against a resolved IP literal
// rather than a hostname. Needed because a public hostname can resolve to a
// private address (DNS rebinding), which hostname checks alone cannot catch.
export function isPrivateIp(addr: string, family: number): boolean {
  if (family === 4) return isBlockedHost(addr);
  const a = addr.toLowerCase();
  if (a === '::1' || a === '::') return true;
  if (a.startsWith('fc') || a.startsWith('fd')) return true; // unique-local
  if (a.startsWith('fe80')) return true; // link-local
  // IPv4-mapped (::ffff:10.0.0.1) -- test the embedded v4 address.
  const mapped = a.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (mapped) return isBlockedHost(mapped[1]);
  return false;
}

/**
 * Validates a URL that the server is about to fetch on a caller's behalf.
 *
 * Price sources are user-configurable, so a host allowlist is not an option
 * here the way it is for the image proxy. Instead we reject non-HTTP schemes,
 * private/loopback/metadata hosts, and hostnames that *resolve* into a private
 * range. Callers must also pass maxRedirects: 0, since this only validates the
 * initial URL and a 302 would otherwise walk straight past it.
 */
export async function assertSafeOutboundUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Blocked non-HTTP protocol: ${parsed.protocol}`);
  }
  if (isBlockedHost(parsed.hostname)) {
    throw new Error(`Blocked host: ${parsed.hostname}`);
  }
  const resolved = await dns.lookup(parsed.hostname, { all: true });
  for (const { address, family } of resolved) {
    if (isPrivateIp(address, family)) {
      throw new Error(`Blocked host ${parsed.hostname} (resolves to ${address})`);
    }
  }
  return parsed;
}

// Caps on caller-supplied arrays. Without these, a single request body under
// the 100kb JSON limit can fan out into thousands of concurrent outbound
// sockets (self-DoS, plus amplification against the sites being scraped).
const MAX_SET_NUMBERS = 50;
const MAX_SOURCES = 15;
const OUTBOUND_CONCURRENCY = 5;

/** Runs an async mapper over items with a bounded number of in-flight calls. */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

// ---------------------------------------------------------------------------
// Rate limiting
//
// These routes are unauthenticated and several of them spend GEMINI_API_KEY
// quota, so without a limiter anyone who finds the deployment can run up the
// bill. This is a fixed-window in-memory limiter.
//
// IMPORTANT deployment caveat: on Vercel each serverless instance has its own
// memory, so the effective limit is per-instance and resets on cold start.
// That makes this best-effort mitigation, not a hard guarantee. Pair it with a
// hard spend cap on the Google Cloud side. To make it authoritative, back the
// counter with a shared store (Vercel KV / Upstash Redis).
// ---------------------------------------------------------------------------

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

/** Behind Vercel's proxy req.ip is the proxy, so prefer the forwarded chain. */
function clientKey(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  const raw = Array.isArray(fwd) ? fwd[0] : fwd;
  const first = raw?.split(',')[0]?.trim();
  return first || req.socket?.remoteAddress || 'unknown';
}

function rateLimit(opts: { windowMs: number; max: number; name: string }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${opts.name}:${clientKey(req)}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);

    if (!bucket || now >= bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + opts.windowMs });
      return next();
    }
    if (bucket.count >= opts.max) {
      const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ error: 'Rate limit exceeded.', retryAfter });
    }
    bucket.count++;
    next();
  };
}

// Opportunistic sweep so the map cannot grow without bound on a long-lived
// process (the dev server); serverless instances are recycled anyway.
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateBuckets) if (now >= v.resetAt) rateBuckets.delete(k);
}, 60_000).unref?.();

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const isValidSetNumber = (v: unknown): v is string =>
  typeof v === 'string' && SET_NUMBER_RE.test(v);

export const isValidIsoDate = (v: unknown): v is string =>
  typeof v === 'string' && ISO_DATE_RE.test(v) && !Number.isNaN(Date.parse(v));

// Matches isValidId in firestore.rules, with a floor so a short guessable
// path segment is rejected before any outbound request is made.
const PLANNED_LIST_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

export const isValidPlannedListToken = (v: unknown): v is string =>
  typeof v === 'string' && PLANNED_LIST_TOKEN_RE.test(v);

/**
 * Converts one Firestore REST "Value" (`{ stringValue: 'x' }`,
 * `{ mapValue: { fields } }`, ...) into plain JSON. The REST API is the only
 * way the server can read Firestore: there is no Admin SDK here by design.
 */
export function decodeFirestoreValue(v: any): unknown {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue?.values ?? []).map(decodeFirestoreValue);
  if ('mapValue' in v) return decodeFirestoreFields(v.mapValue?.fields);
  // referenceValue, geoPointValue, bytesValue: never written by this app.
  return null;
}

export function decodeFirestoreFields(fields: any): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [k, v] of Object.entries(fields)) out[k] = decodeFirestoreValue(v);
  return out;
}

/**
 * Project/database ids for the Firestore REST API. Same sources as the client
 * config in src/lib/firebaseConfig.ts: VITE_FIREBASE_* env vars (present at runtime
 * on Vercel too), else the gitignored firebase-applet-config.json.
 */
function getFirestoreTarget(): { projectId: string; databaseId: string } | null {
  if (process.env.VITE_FIREBASE_PROJECT_ID) {
    return {
      projectId: process.env.VITE_FIREBASE_PROJECT_ID,
      databaseId: process.env.VITE_FIREBASE_DATABASE_ID || '(default)',
    };
  }
  try {
    const cfg = JSON.parse(
      readFileSync(join(process.cwd(), 'firebase-applet-config.json'), 'utf8')
    );
    if (typeof cfg.projectId === 'string' && cfg.projectId) {
      return { projectId: cfg.projectId, databaseId: cfg.firestoreDatabaseId || '(default)' };
    }
  } catch {
    // Missing or unreadable file: fall through to "not configured".
  }
  return null;
}

// Lazily load genAI to avoid startup crashes if the API key is missing.
// The key comes from the environment only: an earlier x-gemini-api-key header
// path was removed, since no client ever sent it and it let a caller hand the
// server an arbitrary credential to use.
function getGenAI() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is missing. Please set it in the server environment.');
  }
  // Disable the SDK's built-in 429/5xx auto-retry (which backs off internally for
  // up to ~60s). We want a rate-limited model to fail fast so callGeminiWithFallback
  // can advance to the next model immediately; our loop owns retry/backoff.
  return new GoogleGenAI({
    apiKey,
    httpOptions: { retryOptions: { attempts: 1 }, timeout: 20000 },
  });
}

const userAgents = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:123.0) Gecko/20100101 Firefox/123.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3.1 Safari/605.1.15',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64; rv:109.0) Gecko/20100101 Firefox/115.0',
];

const getCommonHeaders = () => ({
  'User-Agent': userAgents[Math.floor(Math.random() * userAgents.length)],
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.5',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'cross-site',
  'Upgrade-Insecure-Requests': '1',
});

interface RateLimitError {
  isRateLimit: true;
  retryAfter: number;
  message?: string;
}

interface GeminiCallOptions {
  prompt: string;
  config?: any;
  models?: string[];
  timeoutMs?: number;
  attemptsPerModel?: number;
  // Hard ceiling on total time spent across all models/attempts. Prevents the
  // fallback chain from running long enough to exceed a serverless function's
  // execution limit. Defaults to 40s.
  overallBudgetMs?: number;
  // Returns true when the response text should be accepted. Lets callers reject
  // empty/invalid payloads and fall through to the next attempt/model.
  accept?: (text: string) => boolean;
  logLabel?: string;
}

/**
 * Single Gemini caller used by every AI-backed endpoint. Walks the model
 * fallback chain; for each model retries up to `attemptsPerModel` times with
 * backoff on 503s, and advances to the next model on 429 (rate limit) or other
 * errors. Throws the last error (a RateLimitError when the cause was a 429).
 */
async function callGeminiWithFallback(opts: GeminiCallOptions): Promise<string> {
  const models = opts.models ?? DEFAULT_GEMINI_MODELS;
  const timeoutMs = opts.timeoutMs ?? 15000;
  const attemptsPerModel = opts.attemptsPerModel ?? 3;
  const overallBudgetMs = opts.overallBudgetMs ?? 40000;
  const accept = opts.accept ?? ((t: string) => !!t);
  const label = opts.logLabel ?? 'gemini';
  const startedAt = Date.now();
  let lastError: any;

  for (const model of models) {
    let advanceModel = false;
    for (let attempt = 1; attempt <= attemptsPerModel && !advanceModel; attempt++) {
      if (Date.now() - startedAt > overallBudgetMs) {
        console.warn(
          `[${label}] Gemini fallback budget (${overallBudgetMs}ms) exhausted; giving up.`
        );
        throw lastError ?? new Error('Gemini fallback time budget exhausted');
      }
      try {
        console.log(`[${label}] Trying model ${model} (attempt ${attempt})...`);
        const result: any = await withTimeout(
          getGenAI().models.generateContent({
            model,
            contents: opts.prompt,
            config: opts.config,
          }),
          timeoutMs
        );
        const text = result.text || '';
        if (accept(text)) return text;
        lastError = new Error('Gemini response not acceptable');
      } catch (e: any) {
        lastError = e;
        const msg = e?.message || '';
        if (msg.includes('503')) {
          await sleep(2000 * attempt); // backoff, retry same model
          continue;
        }
        if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
          const retryMatch = msg.match(/retry in ([\d.]+)s/);
          const waitSecs = retryMatch ? Math.ceil(parseFloat(retryMatch[1])) : 90;
          lastError = { isRateLimit: true, retryAfter: waitSecs, message: msg } as RateLimitError;
          advanceModel = true; // move to next model
        } else {
          advanceModel = true; // don't retry other errors (e.g. 404)
        }
      }
    }
  }
  throw lastError ?? new Error('All Gemini models failed');
}

const extractJson = (text: string): string | null => {
  const fenced = text.match(/```json\n([\s\S]*?)\n```/);
  if (fenced) return fenced[1];
  const match = text.match(/\{[\s\S]*\}/);
  return match ? match[0] : null;
};

// Accept predicate for JSON endpoints: only accept a model response we can
// actually parse. An unparseable/prose reply then falls through to the next
// model in callGeminiWithFallback instead of aborting the whole request.
const isParseableJson = (text: string): boolean => {
  const json = extractJson(text);
  if (!json) return false;
  try {
    JSON.parse(json);
    return true;
  } catch {
    return false;
  }
};

// Permanent BrickLink price-source ids. Must match PERMANENT_SOURCE_IDS in
// lib/priceSources.ts. These are fetched by scraping BrickLink's server-rendered price
// guide (the v2 catalog page is JS-rendered and has no prices), not via Gemini.
const BRICKLINK_SOURCE_IDS = ['bricklink'];

// Shops with a built-in lookup (builtInLookupOf in lib/priceSources.ts) are
// read by their own code on the server, never by Gemini or the desktop
// browser's recipes: kocka.hu (lib/kocka.ts, a POST form with a CSRF token)
// and kockaaruhaz.hu (lib/kockaaruhaz.ts, its search cards' microdata), on the
// web and in the desktop app alike, and Tesco (lib/tesco.ts) and alza.hu
// (lib/alza.ts, its LEGO category listing) with a local browser only.
// Each shop is read one request at a time, 1.5 s apart, so a large batch takes
// a while. A web function has 60 s (api/index.ts), so it stops starting a
// shop's lookups after this long; the sets it did not reach get no price from
// that shop this run. The shops run side by side, so each has the whole
// budget. The desktop app has no such limit.
const KOCKA_WEB_BUDGET_MS = 40_000;

type Rates = Record<string, number>;

/** What a built-in shop lookup found for a set: its link and price in forints. */
export interface ShopFind {
  url: string;
  price: number;
  /** Tesco: the Clubcard price, in forints, and when it ends. */
  clubcardPrice?: number;
  clubcardUntil?: string;
}

export interface BuiltInShop {
  /** The quote's store name. */
  store: string;
  lookup: (setNumber: string) => Promise<ShopFind | null>;
  /** How long it may start lookups for; null for no limit. */
  budgetMs: number | null;
}

export type BuiltInShops = Partial<Record<BuiltInLookup, BuiltInShop>>;

/**
 * A built-in shop's quotes for the sets, one lookup per set, in forints. A set
 * the shop does not list gets none, quietly. A failed check (the shop
 * unreachable, a refusal, an unknown answer) is logged once and ends the run,
 * as does the end of the shop's budget when it has one. Never throws.
 */
export const shopQuotes = async (
  shop: BuiltInShop,
  setNumbers: readonly string[],
  rates: Rates
): Promise<Record<string, PriceQuote>> => {
  const out: Record<string, PriceQuote> = {};
  const hufRate = rates.HUF;
  const deadline = shop.budgetMs === null ? Infinity : Date.now() + shop.budgetMs;
  for (const setNumber of new Set(setNumbers)) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const found = await (Number.isFinite(left)
        ? Promise.race([
            shop.lookup(setNumber),
            new Promise<'late'>((resolve) => {
              timer = setTimeout(() => resolve('late'), left);
            }),
          ])
        : shop.lookup(setNumber));
      if (found === 'late') break;
      if (!found) continue;
      out[setNumber] = {
        price: found.price,
        priceHuf: found.price,
        ...(hufRate > 0 ? { priceEur: found.price / hufRate } : {}),
        store: shop.store,
        url: found.url,
        ...(found.clubcardPrice
          ? {
              clubcardPrice: found.clubcardPrice,
              clubcardPriceHuf: found.clubcardPrice,
              ...(found.clubcardUntil ? { clubcardUntil: found.clubcardUntil } : {}),
            }
          : {}),
      };
    } catch (e) {
      console.warn(`${shop.store} price check failed:`, e instanceof Error ? e.message : e);
      break;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return out;
};

/**
 * Quotes from the built-in shops the sources name, by set number and then by
 * source id. Each shop is read once, its quotes going to every source that
 * names it (its default, or a source the user made for the same shop). BrickLink
 * and shops without a lookup here are left to the caller. Never throws.
 */
export const builtInQuotes = async (
  sources: readonly unknown[],
  setNumbers: readonly string[],
  rates: Rates,
  shops: BuiltInShops
): Promise<Record<string, Record<string, PriceQuote>>> => {
  const idsByShop = new Map<BuiltInShop, string[]>();
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    const id = (source as { id?: unknown }).id;
    const kind = builtInLookupOf(source);
    const shop = kind ? shops[kind] : undefined;
    if (!shop || typeof id !== 'string') continue;
    idsByShop.set(shop, [...(idsByShop.get(shop) ?? []), id]);
  }
  const out: Record<string, Record<string, PriceQuote>> = {};
  await mapWithConcurrency([...idsByShop], idsByShop.size || 1, async ([shop, ids]) => {
    const quotes = await shopQuotes(shop, setNumbers, rates);
    for (const [setNumber, quote] of Object.entries(quotes)) {
      for (const id of ids) (out[setNumber] ??= {})[id] = quote;
    }
  });
  return out;
};

// One alza.hu reader per scraper, so its read listing (lib/alza.ts) is shared by
// every batch and card refresh the same browser serves. The first memory given
// for a scraper (the product pages found per set) is the one it keeps.
const alzaReaders = new WeakMap<object, (setNumber: string) => Promise<AlzaPrice | null>>();
function alzaFor(
  scraper: PriceScraper,
  read: (url: string) => Promise<string | null>,
  memory?: AlzaMemory
) {
  let lookup = alzaReaders.get(scraper);
  if (!lookup) {
    lookup = createAlza({ read, ...(memory ? { memory } : {}) }).lookup;
    alzaReaders.set(scraper, lookup);
  }
  return lookup;
}

/**
 * The built-in shops a server can read: kocka.hu and kockaaruhaz.hu by plain
 * HTTP, with the web's time budget when there is no scraper (a web function),
 * none with one; Tesco only when the scraper has a fresh browser session
 * (fetchFreshPageHtml), and alza.hu only when it has a browser at all
 * (fetchPageHtml), so a server without one (the website) never asks those
 * shops. registerApiRoutes uses it, and so does any other host of the price
 * code (the Chrome app's local service) that calls builtInQuotes. alzaMemory
 * keeps the product page found per set (a file in the service's data folder),
 * so alza.hu's later lookups read one page, not the whole listing.
 */
export function createBuiltInShops(
  scraper?: PriceScraper,
  options: { alzaMemory?: AlzaMemory } = {}
): BuiltInShops {
  const budgetMs = scraper ? null : KOCKA_WEB_BUDGET_MS;
  const freshHtml = scraper?.fetchFreshPageHtml?.bind(scraper);
  const pageHtml = scraper?.fetchPageHtml?.bind(scraper);
  return {
    ...(scraper && pageHtml
      ? {
          alza: {
            store: 'alza.hu',
            lookup: alzaFor(scraper, pageHtml, options.alzaMemory),
            budgetMs: null,
          },
        }
      : {}),
    kocka: { store: 'kocka.hu', lookup: lookupKocka, budgetMs },
    kockaaruhaz: { store: 'kockaaruhaz.hu', lookup: lookupKockaAruhaz, budgetMs },
    ...(freshHtml
      ? {
          tesco: {
            store: 'Tesco',
            lookup: createTesco({ read: freshHtml }).lookup,
            budgetMs: null,
          },
        }
      : {}),
  };
}

/** Sources that go to Gemini on the web, or to the browser's recipes on the desktop. */
const isRecipeSource = (source: unknown): boolean =>
  !!source && typeof source === 'object' && builtInLookupOf(source) === null;

const FX_BASE_URL = 'https://api.frankfurter.app';
const FX_TIMEOUT_MS = 5000;
const FX_TTL_MS = 30 * 60 * 1000; // rates move once per business day

// Exchange rates were previously re-fetched on every price request, with no
// timeout on four of the five call sites. Cached per-date ('latest' included)
// with a TTL. On serverless this is per-instance, which is still a large
// reduction in outbound calls.
const fxCache = new Map<string, { rates: Rates; at: number }>();

/**
 * Fetches EUR-based rates for a date ('latest' or YYYY-MM-DD), memoised for
 * FX_TTL_MS. Historical dates are immutable, so those are cached indefinitely.
 */
async function getRates(date: string = 'latest'): Promise<Rates> {
  const historical = date !== 'latest';
  const hit = fxCache.get(date);
  if (hit && (historical || Date.now() - hit.at < FX_TTL_MS)) return hit.rates;

  const res = await axios.get(`${FX_BASE_URL}/${date}?from=EUR`, {
    timeout: FX_TIMEOUT_MS,
  });
  const rates: Rates = Object.assign({}, res.data?.rates, { EUR: 1 });
  if (typeof rates.HUF !== 'number' || !isFinite(rates.HUF) || rates.HUF <= 0) {
    throw new Error('Exchange-rate response missing a usable HUF rate');
  }
  fxCache.set(date, { rates, at: Date.now() });
  return rates;
}

// Normalizes a BrickLink price-guide currency token (e.g. "HUF", "US $", "£")
// to an ISO code we can look up in the EUR-based frankfurter rates.
export function normalizeBrickLinkCurrency(raw: string): string | null {
  const t = raw.trim().toUpperCase();
  if (!t) return null;
  if (/^[A-Z]{3}$/.test(t)) return t; // HUF, EUR, GBP, USD, CHF, PLN, ...
  if (t.includes('US') && t.includes('$')) return 'USD';
  if (t.includes('CA') && t.includes('$')) return 'CAD';
  if (t.includes('AU') && t.includes('$')) return 'AUD';
  if (t.includes('NZ') && t.includes('$')) return 'NZD';
  if (t.includes('HK') && t.includes('$')) return 'HKD';
  if (t === '$') return 'USD';
  if (t === '£') return 'GBP';
  if (t === '€') return 'EUR';
  return null;
}

// rates are units-of-currency per 1 EUR (frankfurter, from=EUR), incl. HUF.
export function convertToHuf(amount: number, cur: string, rates: Rates): number | null {
  if (cur === 'HUF') return amount;
  const rate = rates[cur];
  if (!rate || !rates.HUF) return null;
  return (amount / rate) * rates.HUF;
}

interface BrickLinkPrices {
  cheapestHuf: number | null;
  cheapestCondition: string | null; // 'New (sealed)' | 'New (complete)'
}

/** One lot from BrickLink's catalogifs.ajax listing endpoint (fields we use). */
export interface BrickLinkLot {
  codeNew?: string; // 'N' | 'U'
  codeComplete?: string; // 'S' sealed | 'C' complete | 'B' incomplete | 'X' not stated
  strDesc?: string;
  mDisplaySalePrice?: string; // e.g. "HUF 2,031.27", "US $12.34", "EUR 5.57"
}

// Sellers regularly list a partial set as "Complete", so the completeness code
// alone is not enough: the cheapest "C" lot for 75437 was "No Minifigures ONLY
// speeder". These match the phrasings seen on real listings; deliberately
// narrow, so "no box" or "only opened for inventory" still count as complete.
const INCOMPLETE_LOT_RE = new RegExp(
  [
    String.raw`\b(?:no|without|w\/o|missing|minus|excl(?:\.|uding)?|ohne|sans|senza)\s+(?:the\s+|any\s+)?(?:mini\s?-?fig(?:ure)?s?|minifiguren|figures?|figs?|figurines?)`,
    String.raw`\b(?:incomplete|unvollst[aä]ndig|not complete|parts? missing|missing (?:parts?|pieces?))\b`,
    String.raw`\b(?:only|nur)\s+(?:the\s+)?(?:set|speeder|vehicle|ship|parts|bricks|build|model|car|bike|figures?|mini\s?figs?|minifigures?|instructions?|box)\b`,
    String.raw`\b(?:speeder|vehicle|ship|parts|bricks|build|model|car|bike|figures?|mini\s?figs?|minifigures?|instructions?|box)\s+only\b`,
  ].join('|'),
  'i'
);

export const isIncompleteLotDescription = (desc: string): boolean => INCOMPLETE_LOT_RE.test(desc);

/**
 * Picks the cheapest New lot that is sealed or complete. Incomplete ('B') and
 * unstated ('X') lots are excluded, as are lots whose description says parts
 * or minifigures are missing. Prices are compared in HUF because the display
 * currency follows the visitor's region, not the seller's.
 */
export function pickCheapestNewLot(
  lots: BrickLinkLot[],
  rates: Rates
): { huf: number; completeness: 'S' | 'C' } | null {
  let best: { huf: number; completeness: 'S' | 'C' } | null = null;
  for (const lot of lots) {
    if (lot.codeNew !== 'N') continue;
    if (lot.codeComplete !== 'S' && lot.codeComplete !== 'C') continue;
    if (lot.strDesc && isIncompleteLotDescription(lot.strDesc)) continue;

    const m = (lot.mDisplaySalePrice || '').match(/^(.*?)\s*([\d,]+(?:\.\d+)?)\s*$/);
    if (!m) continue;
    const cur = normalizeBrickLinkCurrency(m[1]);
    const amount = parseFloat(m[2].replace(/,/g, ''));
    if (!cur || !isFinite(amount) || amount <= 0) continue;
    const huf = convertToHuf(amount, cur, rates);
    if (huf == null) continue;

    if (!best || huf < best.huf) best = { huf, completeness: lot.codeComplete };
  }
  return best;
}

// BrickLink's internal item id never changes for a set number, so it is cached
// for the life of the process to save a page load per set on every refresh.
const brickLinkItemIds = new Map<string, number>();

async function getBrickLinkItemId(setNumber: string): Promise<number | null> {
  const cached = brickLinkItemIds.get(setNumber);
  if (cached) return cached;
  const r = await axios.get(
    `https://www.bricklink.com/v2/catalog/catalogitem.page?S=${setNumber}-1`,
    {
      headers: getCommonHeaders(),
      timeout: 8000,
    }
  );
  const m = String(r.data).match(/idItem:\s*(\d+)/);
  if (!m) return null;
  const id = Number(m[1]);
  brickLinkItemIds.set(setNumber, id);
  return id;
}

/**
 * Returns the cheapest New, non-incomplete BrickLink listing for a set, in HUF.
 *
 * Previously this read the price guide's aggregate "Min Price", which mixes in
 * incomplete lots (75437 showed 5 EUR for "Speeder only") and also considered
 * Used. The listing endpoint exposes per-lot completeness, so lots are filtered
 * individually instead. Returns null if nothing qualifies.
 */
async function fetchBrickLinkPrices(
  setNumber: string,
  rates: Rates
): Promise<BrickLinkPrices | null> {
  try {
    const itemId = await getBrickLinkItemId(setNumber);
    if (!itemId) return null;
    // rpp=500 covers every set seen so far in one page (75437 has 145 New
    // lots); the list comes back cheapest first, so a truncated tail would
    // only ever hold more expensive lots.
    const r = await axios.get('https://www.bricklink.com/ajax/clone/catalogifs.ajax', {
      params: { itemid: itemId, cond: 'N', rpp: 500, pi: 1, iconly: 0 },
      headers: {
        ...getCommonHeaders(),
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `https://www.bricklink.com/v2/catalog/catalogitem.page?S=${setNumber}-1`,
      },
      timeout: 8000,
    });
    const lots: BrickLinkLot[] = Array.isArray(r.data?.list) ? r.data.list : [];
    const best = pickCheapestNewLot(lots, rates);
    if (!best) return null;
    return {
      cheapestHuf: best.huf,
      cheapestCondition: best.completeness === 'S' ? 'New (sealed)' : 'New (complete)',
    };
  } catch (e: any) {
    console.warn('BrickLink listing fetch failed:', e?.message || e);
    return null;
  }
}

/**
 * Scrapes the product image for a single set via cheerio (Brickset first, then
 * lego.com's og:image), mirroring the image logic in /api/lego. Returns null
 * when nothing could be scraped. Used so batch image fetching tries cheap,
 * reliable scraping before falling back to Gemini/AI search.
 */
async function scrapeSetImage(
  setNumber: string,
  fetchHtml: HtmlFetcher = axiosHtml,
  legoFirst = false
): Promise<string | null> {
  const fromBrickset = async () => {
    const bs = await fetchHtml(`https://brickset.com/sets/${setNumber}-1`);
    return bs ? parseBricksetSetPage(bs).image : null;
  };
  const fromLego = async () => {
    const hu = await fetchHtml(`https://www.lego.com/hu-hu/product/${setNumber}`);
    return hu ? parseLegoProductPage(hu).image : null;
  };
  // The browser (desktop) can read LEGO.com's own, larger product image.
  return legoFirst
    ? ((await fromLego()) ?? (await fromBrickset()))
    : ((await fromBrickset()) ?? (await fromLego()));
}

// ---------------------------------------------------------------------------
// Page fetching and parsing for the set-details, image and minifigure routes.
//
// The parsers take HTML, not a URL, so the same logic serves both ways of
// getting a page: a plain request (web and desktop) and, on desktop, the
// local browser, which gets past the bot checks and JavaScript-only pages
// that defeat a plain request. That browser pass is what replaces the Gemini
// fallbacks in the desktop app.
// ---------------------------------------------------------------------------

/** Resolves with page HTML, or null on any failure. */
export type HtmlFetcher = (
  url: string,
  opts?: { headers?: Record<string, string>; timeout?: number }
) => Promise<string | null>;

/**
 * How long a 429's Retry-After asks to wait, in ms (delay-seconds or an HTTP
 * date), at most `capMs`; null when the header is absent or not understood.
 */
export function retryAfterMs(value: unknown, capMs = 15_000, now = Date.now()): number | null {
  const text = Array.isArray(value) ? String(value[0] ?? '') : String(value ?? '');
  if (!text.trim()) return null;
  const seconds = /^\s*\d+\s*$/.test(text) ? Number(text) : (Date.parse(text) - now) / 1000;
  if (!Number.isFinite(seconds)) return null;
  return Math.min(Math.max(seconds, 0) * 1000, capMs);
}

// Brickset (behind Cloudflare) answers a quick run of set pages with 429 and a Retry-After of
// about 15 s: measured live on 29 Dec 2026, 6 pages in a row at one a second were read, the
// next 16 got 429 (LT.THEME-AUTO). A page that failed so was read as "no theme, no name" and the
// caller went on to LEGO.com (403 for a plain request) or Gemini, so only the first few sets of
// an Update All had a theme. The one retry waits what the answer asks.
const BRICKSET_PAGE = /^https:\/\/brickset\.com\//;

/**
 * The response a failed request carries (axios puts it on the error), read from
 * an unknown error through a narrowing, so a thrown string or null is just "no
 * response". Not axios.isAxiosError: a plain object with a response counts too.
 */
function errorResponse(e: unknown): { status?: unknown; headers?: Record<string, unknown> } | null {
  if (typeof e !== 'object' || e === null || !('response' in e)) return null;
  const response = e.response;
  if (typeof response !== 'object' || response === null) return null;
  return response as { status?: unknown; headers?: Record<string, unknown> };
}

/**
 * What one plain read of a page came to (LT.THEME-AUTO.FIX2): its text, or none and the HTTP status
 * that refused it (null when there was no status: a timeout, a network error, a body that is not
 * text). `axiosHtml` hands every other caller only the text, so a failure there is still null.
 */
interface PageRead {
  html: string | null;
  status: number | null;
}

// Only ever called with fixed brickset.com / lego.com URLs built from a
// validated set number, so no outbound-URL check is needed here.
async function readPage(url: string, opts: Parameters<HtmlFetcher>[1] = {}): Promise<PageRead> {
  const get = () =>
    axios.get(url, {
      headers: { ...getCommonHeaders(), ...opts.headers },
      timeout: opts.timeout ?? 8000,
    });
  try {
    let r;
    try {
      r = await get();
    } catch (e: unknown) {
      const response = errorResponse(e);
      const wait =
        response?.status === 429 ? retryAfterMs(response.headers?.['retry-after']) : null;
      if (wait === null || !BRICKSET_PAGE.test(url)) throw e;
      console.warn(`Rate limited by ${new URL(url).host}, trying ${url} again in ${wait} ms`);
      await sleep(wait + 500);
      r = await get();
    }
    return { html: typeof r.data === 'string' ? r.data : null, status: null };
  } catch (e: unknown) {
    console.warn(`Fetch failed for ${url}:`, e instanceof Error && e.message ? e.message : e);
    const status = errorResponse(e)?.status;
    return { html: null, status: typeof status === 'number' ? status : null };
  }
}

const axiosHtml: HtmlFetcher = async (url, opts) => (await readPage(url, opts)).html;

export interface MinifigureInfo {
  id: string;
  name: string;
  image: string | null;
}

/**
 * A Brickset set page: English name, main image, RRP in EUR (0 if none) and the
 * LEGO theme ('' when the page names none), grouped by the user's table
 * (canonicalTheme in lib/themes.ts: DC and Batman together, Creator 3-in-1 on
 * its own).
 */
export function parseBricksetSetPage(html: string): {
  name: string;
  image: string | null;
  priceEur: number;
  theme: string;
} {
  const $ = cheerio.load(html);
  const title = $('h1').first().text().trim();
  // Brickset titles leaked and unannounced sets "{?}" until the name is
  // known; that placeholder is how sets ended up named "{?}" in the app.
  const stripped = title ? title.replace(/^\d+\s/, '') : '';
  // Items it has no name for at all are titled with the bare number
  // ("633412-1"), which is no name either.
  const name =
    /^\{\?\}$/.test(stripped.trim()) || /^\d+(-\d+)?$/.test(stripped.trim()) ? '' : stripped;
  const image =
    $('a.highslide img').attr('src') ||
    $('img[src*="images.brickset.com/sets/images"]').attr('src') ||
    null;
  const rrpText = $('dt:contains("RRP")').next('dd').text();
  const eur = rrpText.match(/€([\d.]+)/);
  const usd = rrpText.match(/\$([\d.]+)/);
  const priceEur = eur ? parseFloat(eur[1]) : usd ? parseFloat(usd[1]) * 0.9 : 0;
  // The details list holds "Theme group" (Licensed), "Theme" (Star Wars) and
  // "Subtheme": the label is matched exactly, since "Theme" starts "Theme group".
  const detail = (label: string): string => {
    let found = '';
    $('dt').each((_i, el) => {
      if (found || $(el).text().trim() !== label) return;
      found = $(el).next('dd').text().replace(/\s+/g, ' ').trim();
    });
    return found;
  };
  const theme = canonicalTheme(detail('Theme'), detail('Subtheme'));
  return { name, image, priceEur: Number.isFinite(priceEur) ? priceEur : 0, theme };
}

/**
 * The theme a rendered LEGO.com product page files the set under (LT.THEME-AUTO),
 * grouped by canonicalTheme. The page lists it twice, checked live on the en-us
 * page of 75192 (29 Dec 2026): as a link among the product overview's category
 * links (`data-test="product-overview-category-<name>"`, its href under
 * `/themes/`, where the other links point to `/categories/`) and as the
 * breadcrumb's second item in the page's BreadcrumbList data. The links come
 * first, the breadcrumb is the second source. A set LEGO files under more than one
 * theme ("Minifigures" and "Star Wars" for an up-scaled figure) is filed under
 * the first that is not the generic "Minifigures". '' when the page names none
 * (a retired set's page, LEGO's not-found page).
 */
function legoPageTheme($: cheerio.CheerioAPI): string {
  const names: string[] = [];
  $('a[data-test^="product-overview-category-"]').each((_i, el) => {
    if (/\/themes\//.test($(el).attr('href') ?? '')) names.push($(el).text());
  });
  if (!names.length) {
    $('script[type="application/ld+json"]').each((_i, el) => {
      try {
        const data = JSON.parse($(el).text());
        for (const node of [data, ...(Array.isArray(data?.['@graph']) ? data['@graph'] : [])]) {
          if (node?.['@type'] !== 'BreadcrumbList') continue;
          const listed: unknown = node.itemListElement ?? [];
          for (const entry of Array.isArray(listed) ? (listed as unknown[]) : [listed]) {
            const crumb = (typeof entry === 'object' && entry !== null ? entry : {}) as {
              item?: unknown;
              name?: unknown;
            };
            if (/\/themes\//.test(String(crumb.item ?? ''))) names.push(String(crumb.name ?? ''));
          }
        }
      } catch {
        /* not JSON */
      }
    });
  }
  const themes = names.map((n) => canonicalTheme(n)).filter(Boolean);
  return themes.find((t) => t !== 'Minifigures') ?? themes[0] ?? '';
}

/**
 * A LEGO.com product page: displayed name, price in the page's currency (HUF
 * on hu-hu), image, and the theme the page files the set under ('' when none;
 * read from the en-us page, whose names the app's grouping knows). `isProduct`
 * is false for LEGO's not-found page, whose h1 ("OH BRICKS!" / "A kockába!")
 * must never be taken for a set name; leaked and unannounced sets land there.
 */
export function parseLegoProductPage(html: string): {
  name: string;
  priceHuf: number;
  image: string | null;
  isProduct: boolean;
  theme: string;
} {
  const $ = cheerio.load(html);
  const canonical = $('link[rel="canonical"]').attr('href') || '';
  let hasProductLd = false;
  const priceText = $('span[data-test="product-price"]').first().text().trim();
  let priceHuf = parseInt(priceText.replace(/[^0-9]/g, ''), 10) || 0;
  if (!priceHuf)
    priceHuf = parseInt($('meta[property="product:price:amount"]').attr('content') || '0', 10) || 0;
  // The rendered page (what the desktop browser returns) also carries
  // schema.org Product data, which survives markup changes better.
  $('script[type="application/ld+json"]').each((_i, el) => {
    try {
      const data = JSON.parse($(el).text());
      for (const node of [data, ...(Array.isArray(data?.['@graph']) ? data['@graph'] : [])]) {
        if (!/Product/i.test(String(node?.['@type'] ?? ''))) continue;
        hasProductLd = true;
        const offers = [].concat(node?.offers ?? []) as any[];
        const p = Math.round(Number(offers[0]?.price ?? offers[0]?.lowPrice));
        if (!priceHuf && p > 0) priceHuf = p;
      }
    } catch {
      /* not JSON */
    }
  });
  const isProduct = priceHuf > 0 || hasProductLd || /\/product\//.test(canonical);
  const image = isProduct
    ? $('meta[property="og:image"]').attr('content') ||
      $('img[class*="ProductImage"]').first().attr('src') ||
      null
    : null;
  const name = isProduct
    ? $('h1[data-test="product-overview-name"]').first().text().trim() ||
      $('h1').first().text().trim()
    : '';
  return { name, priceHuf, image, isProduct, theme: isProduct ? legoPageTheme($) : '' };
}

/** Brickset's "minifigs in set" page. */
export function parseBricksetMinifigs(html: string): MinifigureInfo[] {
  const $ = cheerio.load(html);
  const out: MinifigureInfo[] = [];
  $('article.set').each((_i, el) => {
    const href = $(el).find('h1 a').attr('href') || '';
    const img = $(el).find('img').attr('src');
    const name = $(el).find('h1 a').html();
    const match = href.match(/\/minifigs\/([^/]+)\//);
    if (match && name) {
      out.push({
        id: match[1],
        name: name
          .toString()
          .replace(/<[^>]*>?/gm, '')
          .trim(),
        image: img || null,
      });
    }
  });
  return out;
}

/** Brickset set search, for collectible minifigure series (one sub-set per figure). */
export function parseBricksetSeriesSearch(html: string, setNumber: string): MinifigureInfo[] {
  const $ = cheerio.load(html);
  const out: MinifigureInfo[] = [];
  $('.set').each((_i, el) => {
    const heading = $(el).find('h1 a').clone().children().remove().end().text().trim();
    const url = $(el).find('h1 a').attr('href') || '';
    let image = $(el).find('img').attr('src');
    // Figures listed before their pictures carry the site's relative placeholder.
    if (image && (!/^https?:\/\//.test(image) || /blankbox/.test(image))) image = undefined;
    if (image) image = image.replace('/small/', '/images/');

    const match = url.match(new RegExp(`/sets/${setNumber}-(\\d+)/`));
    if (!match) return;
    const subId = match[1];
    const name = heading.replace(`${setNumber}:`, '').trim();
    if (name.startsWith('LEGO Minifigures')) return;
    const lower = name.toLowerCase();
    if (
      parseInt(subId) > 0 &&
      !lower.includes('random pack') &&
      !lower.includes('sealed box') &&
      !lower.includes('complete')
    ) {
      out.push({ id: `${setNumber}-${subId}`, name, image: image || null });
    }
  });
  return out.sort((a, b) => parseInt(a.id.split('-')[1]) - parseInt(b.id.split('-')[1]));
}

/**
 * Whether Brickset's set search shows `setNumber` as a collectible series: it
 * lists a series with its random pack (sub-set 0) and its complete set, also
 * before any figure is known. A regular set has neither.
 */
export function isBricksetSeries(html: string, setNumber: string): boolean {
  const $ = cheerio.load(html);
  return $('.set')
    .toArray()
    .some((el) => {
      const url = $(el).find('h1 a').attr('href') || '';
      const match = url.match(new RegExp(`/sets/${setNumber}-(\\d+)/`));
      if (!match) return false;
      const heading = $(el).find('h1 a').clone().children().remove().end().text().trim();
      return match[1] === '0' || /\{random pack\}|\s-\s(complete|sealed box)$/i.test(heading);
    });
}

/**
 * A series' figures from Brickset's set search, one sub-set each (its
 * "minifigs in" page for sub-set 1 names only the first figure); for any
 * other set, the minifigures in it. An unreadable search page gives none, so
 * the caller's next way of reading (the browser, Gemini) gets its turn.
 */
async function scrapeMinifigures(
  setNumber: string,
  fetchHtml: HtmlFetcher
): Promise<MinifigureInfo[]> {
  const search = await fetchHtml(`https://brickset.com/sets?query=${setNumber}`, {
    timeout: 10000,
  });
  if (!search) return [];
  if (isBricksetSeries(search, setNumber)) return parseBricksetSeriesSearch(search, setNumber);
  const inSet = await fetchHtml(`https://brickset.com/minifigs/in-${setNumber}-1`, {
    timeout: 10000,
  });
  return inSet ? parseBricksetMinifigs(inSet) : [];
}

interface LegoInfo {
  name: string;
  priceHuf: number;
  image: string | null;
  url: string;
  isTemporary?: boolean;
  releaseDate?: string | null;
  /**
   * The LEGO theme from Brickset's set page, grouped by the user's table
   * (lib/themes.ts); absent when the page names none or was not read.
   */
  theme?: string;
}

/**
 * Desktop set details, LEGO.com first: in a real browser its bot protection
 * and client-side rendering are no obstacle, so the official HUF price, the
 * product image and LEGO's own English name (en-us page) come straight from
 * the source. Brickset (plain request, then browser) fills in only what
 * LEGO.com lacks, which covers leaked, unannounced and retired sets. The theme
 * is the one LEGO.com's en-us page files the set under, Brickset's when that
 * page names none; a caller that has it already passes `needTheme` false, and
 * then no page is read for it.
 */
async function scrapeLegoInfoViaBrowser(
  setNumber: string,
  skipImage: boolean,
  browserHtml: HtmlFetcher,
  needTheme = true
): Promise<{ result?: LegoInfo; name: string | null; image: string | null }> {
  const url = `https://www.lego.com/hu-hu/product/${setNumber}`;
  const huHtml = await browserHtml(url);
  const hu = huHtml ? parseLegoProductPage(huHtml) : null;

  if (hu?.isProduct) {
    const enHtml = await browserHtml(`https://www.lego.com/en-us/product/${setNumber}`);
    const en = enHtml ? parseLegoProductPage(enHtml) : null;
    let name = en?.isProduct && en.name ? en.name : '';
    let image = skipImage ? null : hu.image;
    let priceHuf = hu.priceHuf;
    // The theme is LEGO.com's own (the en-us page read just above, no extra page); Brickset's
    // only fills it in for a set the page does not file under one.
    let theme = needTheme && en?.isProduct ? en.theme : '';

    // Brickset only for gaps: an English name, an image, or the RRP of a set
    // LEGO.com lists without a price (sold out, retired); and for the theme
    // when LEGO.com's page named none.
    if (!name || (!skipImage && !image) || !priceHuf || (needTheme && !theme)) {
      const bsHtml =
        (await axiosHtml(`https://brickset.com/sets/${setNumber}-1`, { timeout: 7000 })) ??
        (await browserHtml(`https://brickset.com/sets/${setNumber}-1`));
      const bs = bsHtml ? parseBricksetSetPage(bsHtml) : null;
      if (bs) {
        theme = theme || bs.theme;
        name = name || bs.name;
        if (!skipImage) image = image || bs.image;
        if (!priceHuf && bs.priceEur > 0) {
          priceHuf = await getRates()
            .then((r) => Math.round(bs.priceEur * r.HUF))
            .catch(() => 0);
        }
      }
    }
    return {
      result: { name: name || hu.name, priceHuf, image, url, ...(theme ? { theme } : {}) },
      name: name || hu.name,
      image,
    };
  }

  // Not on LEGO.com: Brickset by plain request, then through the browser.
  const viaRequest = await scrapeLegoInfo(setNumber, skipImage, axiosHtml);
  if (viaRequest.result) return viaRequest;
  const viaBrowser = await scrapeLegoInfo(setNumber, skipImage, browserHtml);
  return {
    ...viaBrowser,
    name: viaBrowser.name ?? viaRequest.name,
    image: viaBrowser.image ?? viaRequest.image,
  };
}

// The local-browser branches of the set-details, minifigure and image routes,
// as functions: the routes call them with the desktop app's scraper, and the
// local service (service/) runs them for the refreshes it answers.

/** A set's details as GET /api/lego/:setNumber answers them. */
export type SetDetails = LegoInfo;

/**
 * GET /api/lego/:setNumber with a local browser, no AI: LEGO.com first,
 * Brickset for gaps, and a name without a price returned provisional (the
 * way Gemini results from fan sites are). Null when neither knows the set.
 */
export async function setDetailsViaBrowser(
  setNumber: string,
  skipImage: boolean,
  browserHtml: HtmlFetcher,
  needTheme = true
): Promise<SetDetails | null> {
  const info = await scrapeLegoInfoViaBrowser(setNumber, skipImage, browserHtml, needTheme);
  if (info.result) return info.result;
  if (!info.name) return null;
  return {
    name: info.name,
    priceHuf: 0,
    image: info.image,
    url: `https://www.lego.com/hu-hu/product/${setNumber}`,
    isTemporary: true,
    releaseDate: null,
  };
}

/** A theme-only read that no source could make, as against one that read a page naming no theme. */
export class ThemeReadFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ThemeReadFailed';
  }
}

/**
 * A set's theme alone, for GET /api/lego/:setNumber?themeOnly=true, which the page's backfill of
 * the sets already added asks (LT.THEME-AUTO): one LEGO.com page and, only when that names none,
 * one Brickset page. With a local browser the en-us LEGO.com page is read first (its names are
 * the ones the app groups by); a plain request cannot read LEGO.com (403), so the website goes to
 * Brickset alone and never to Gemini (a guess would be filed as if it were read).
 *
 * '' means no source names a theme: a Brickset page that was read and names none, or Brickset's own
 * 404 (it does not know the set). A read that could not be made, with no theme found elsewhere (the
 * one 429 retry also throttled, a timeout, a network error, a 5xx, a body that is no page), throws
 * `ThemeReadFailed`, which the route answers with 502, so the page's backfill tells it from "no
 * theme" and does not note the set as having none for a week (LT.THEME-AUTO.FIX2).
 */
export async function scrapeSetTheme(
  setNumber: string,
  browserHtml: HtmlFetcher | null
): Promise<string> {
  if (browserHtml) {
    const enHtml = await browserHtml(`https://www.lego.com/en-us/product/${setNumber}`);
    const en = enHtml ? parseLegoProductPage(enHtml) : null;
    if (en?.isProduct && en.theme) return en.theme;
  }
  const url = `https://brickset.com/sets/${setNumber}-1`;
  const plain = await readPage(url, { timeout: 7000 });
  // Brickset's own answer that it has no such set is a definitive "no theme", not a failed read.
  if (plain.html === null && plain.status === 404) return '';
  const bsHtml = plain.html ?? (browserHtml ? await browserHtml(url) : null);
  if (!bsHtml) {
    throw new ThemeReadFailed(
      `Brickset's page for set ${setNumber} could not be read (${
        plain.status === null ? 'no answer' : `status ${plain.status}`
      }).`
    );
  }
  return parseBricksetSetPage(bsHtml).theme;
}

/** GET /api/minifigures/:setNumber with a local browser: Brickset by plain request, then through the browser. */
export async function minifiguresViaBrowser(
  setNumber: string,
  browserHtml: HtmlFetcher
): Promise<MinifigureInfo[]> {
  const figures = await scrapeMinifigures(setNumber, axiosHtml);
  return figures.length ? figures : scrapeMinifigures(setNumber, browserHtml);
}

/**
 * POST /api/batch-images' scraping into `found`: a plain request for every
 * set (bounded concurrency), then, with a local browser, LEGO.com and
 * Brickset in it for the misses, one at a time. Returns the sets still
 * without an image.
 */
export async function scrapeSetImages(
  setNumbers: string[],
  browserHtml: HtmlFetcher | null,
  found: Record<string, string>
): Promise<string[]> {
  const missing: string[] = [];
  await mapWithConcurrency(setNumbers, OUTBOUND_CONCURRENCY, async (setNumber) => {
    const img = await scrapeSetImage(setNumber);
    if (img) found[setNumber] = img;
    else missing.push(setNumber);
  });
  if (!browserHtml) return missing;
  const still: string[] = [];
  for (const setNumber of missing) {
    const img = await scrapeSetImage(setNumber, browserHtml, true);
    if (img) found[setNumber] = img;
    else still.push(setNumber);
  }
  return still;
}

/**
 * Set details from Brickset, then LEGO.com. `result` is set when a usable
 * answer was found; otherwise the best name and image seen are returned so a
 * later pass (browser or Gemini) can fall back on them.
 */
async function scrapeLegoInfo(
  setNumber: string,
  skipImage: boolean,
  fetchHtml: HtmlFetcher
): Promise<{ result?: LegoInfo; name: string | null; image: string | null; theme?: string }> {
  const url = `https://www.lego.com/hu-hu/product/${setNumber}`;
  let name: string | null = null;
  let image: string | null = null;
  let theme = '';

  // 1. Brickset: English name, image, RRP and theme.
  const bsHtml = await fetchHtml(`https://brickset.com/sets/${setNumber}-1`, { timeout: 7000 });
  if (bsHtml) {
    const bs = parseBricksetSetPage(bsHtml);
    theme = bs.theme;
    if (bs.name) name = bs.name;
    if (!skipImage && bs.image) image = bs.image;
    let priceHuf = 0;
    if (bs.priceEur > 0) {
      try {
        priceHuf = Math.round(bs.priceEur * (await getRates()).HUF);
      } catch (e: any) {
        // Previously fell back to a hardcoded 395 HUF/EUR silently, so a broken
        // rate source looked identical to a working one. Leave priceHuf at 0.
        console.warn(
          `Exchange-rate lookup failed for ${setNumber}, leaving priceHuf unset:`,
          e?.message || e
        );
      }
    }
    if (priceHuf > 0 || bs.name) {
      return {
        result: {
          name: bs.name,
          priceHuf,
          image: skipImage ? null : bs.image,
          url,
          ...(theme ? { theme } : {}),
        },
        name,
        image,
      };
    }
  }

  // 2. LEGO.com (HU) for the price, then the en-us page for the English name.
  const huHtml = await fetchHtml(url, { timeout: 7000 });
  if (huHtml) {
    const hu = parseLegoProductPage(huHtml);
    if (!skipImage && hu.image) image = image ?? hu.image;
    if (hu.name) name = name ?? hu.name;
    if (hu.priceHuf > 0) {
      const enHtml = await fetchHtml(`https://www.lego.com/en-us/product/${setNumber}`, {
        timeout: 5000,
        headers: {
          'Accept-Language': 'en-US,en;q=0.9',
          Cookie: 'cs-setCountry=US; cs-setLanguage=en_US; cs-CountryRegion=US;',
        },
      });
      const en = enHtml ? parseLegoProductPage(enHtml) : null;
      const enName = en?.name ?? '';
      // The en-us page's own theme, when Brickset gave none.
      theme = theme || en?.theme || '';
      const finalName = enName || hu.name || `Lego Set ${setNumber}`;
      return {
        result: {
          name: finalName,
          priceHuf: hu.priceHuf,
          image: skipImage ? null : hu.image,
          url,
          ...(theme ? { theme } : {}),
        },
        name,
        image,
        theme,
      };
    }
  }
  return { name, image, theme };
}

/**
 * Reads prices through a real browser. Implemented by the desktop app
 * (Playwright); the web deployment never supplies one and uses Gemini.
 * Implementations must serialise their own page loads.
 */
/** A browser-scraped price, with the listing's own title and image. */
export interface ScrapedPrice {
  /** In the source's own currency. */
  price: number;
  url: string | null;
  /** The shop's title for the listing, as shown. */
  title?: string | null;
  /** The shop's image for the listing (absolute URL). */
  image?: string | null;
}

export interface PriceScraper {
  /** Price in the source's own currency, or null when the page has none. */
  scrapePrice(
    source: { id: string; urlTemplate: string; scraper?: unknown },
    setNumber: string
  ): Promise<ScrapedPrice | null>;
  /**
   * The fully rendered HTML of a page, loaded in the browser. Replaces the
   * Gemini fallbacks for set details, images and minifigures on desktop.
   */
  fetchPageHtml?(url: string): Promise<string | null>;
  /**
   * A page's HTML read in a session that keeps no cookies or storage between
   * reads, for a shop whose bot wall refuses the usual browser (Tesco).
   */
  fetchFreshPageHtml?(url: string): Promise<string | null>;
  /** For teaching: a compact HTML excerpt of a page, centred on `focus`. */
  capturePage?(url: string, focus: string): Promise<PageCapture | null>;
  /** For teaching: runs a candidate recipe on a live page. */
  testRecipe?(url: string, setNumber: string, recipe: ScrapeRecipe): Promise<RecipeTestResult>;
}

export interface PageCapture {
  html: string;
  title: string;
  finalUrl: string;
}

export interface ApiOptions {
  scraper?: PriceScraper;
  /**
   * Per-IP rate limiting (default on). The limits protect the public
   * deployment's Gemini quota; the local service serves one user on loopback,
   * where they only cut a full "Update all" off after 12 sets.
   */
  rateLimit?: boolean;
  /**
   * The website's own Google session routes, /api/session* (default on). The
   * local service turns them off: it holds no session cookie of its own.
   */
  webSession?: boolean;
  /** Tests: the fetch the session routes reach Google's token endpoint with. */
  sessionFetch?: typeof fetch;
  /** Tests: how GET /api/last-chance reaches lego.com (a stored copy of the page, never the live site). */
  lastChanceFetcher?: LastChanceFetcher;
  /** Where a failed teach run says the Gemini key comes from (default: GEMINI_API_KEY in the server environment). */
  geminiKeyHint?: string;
  /** Where the alza.hu reader keeps the product page it found per set (the service's own file). */
  alzaMemory?: AlzaMemory;
  /** Tests: how GET /api/minifig-codes/sources reaches GitHub (stored copies, never the live sources). */
  minifigSourcesGetter?: TextGetter;
}

/** GET /api/minifig-codes/sources: one read of the sources an hour per instance, a failed one kept 10 minutes. */
const MINIFIG_SOURCES_TTL_MS = 60 * 60_000;
const MINIFIG_SOURCES_FAIL_MS = 10 * 60_000;

/** GitHub's raw files and its API, read with plain HTTP: fixed hosts, no redirect followed, small bodies only. */
const axiosTextGetter: TextGetter = async (url) => {
  const res = await axios.get<string>(url, {
    responseType: 'text',
    transformResponse: (data) => data,
    timeout: 10_000,
    maxRedirects: 0,
    maxContentLength: 2_000_000,
    validateStatus: () => true,
    headers: {
      'User-Agent': 'lego-tracker (github.com/zgyorkei/lego-tracker)',
      Accept: url.startsWith('https://api.github.com/')
        ? 'application/vnd.github+json'
        : 'text/plain, */*',
    },
  });
  return { status: res.status, text: typeof res.data === 'string' ? res.data : '' };
};

const DESKTOP_GEMINI_KEY_HINT =
  'Check that GEMINI_API_KEY is set to a working Gemini key in the server environment.';

const noLimit = (_req: Request, _res: Response, next: NextFunction) => next();

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

interface GoogleTokenAnswer {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
  error?: string;
}

/** One call to Google's token endpoint: its status and answer (an empty one when not JSON). */
async function googleToken(
  fetchImpl: typeof fetch,
  params: Record<string, string>
): Promise<{ status: number; body: GoogleTokenAnswer }> {
  const res = await withTimeout(
    fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      redirect: 'error',
    }),
    10_000
  );
  let body: GoogleTokenAnswer = {};
  try {
    body = (await res.json()) as GoogleTokenAnswer;
  } catch {
    // Not JSON: the status says enough.
  }
  return { status: res.status, body };
}

/**
 * The website's own Google session (lib/session.ts), for a copy that reads the
 * desktop's data through Google Drive. The page signs in with Google Identity
 * Services' code popup and posts the code here; the refresh token stays sealed
 * in an httpOnly cookie, and the page gets short-lived Drive access tokens.
 * Same-site only (our X-Requested-With, the site's own Origin, a SameSite=Strict
 * cookie), never cached, and no CORS headers. Signing out never revokes the
 * grant: Google ties it to the project, so a revoke would also cut the
 * desktop's and every other browser's Drive access.
 */
function registerSessionRoutes(app: Express, limited: boolean, fetchImpl: typeof fetch): void {
  const limit = limited ? rateLimit({ windowMs: 60_000, max: 30, name: 'session' }) : noLimit;
  const sameSite = (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    const ok = isSameSiteCall({
      method: req.method,
      origin: req.get('origin'),
      requestedWith: req.get('x-requested-with'),
      host: req.get('host'),
      forwardedHost: req.get('x-forwarded-host'),
      forwardedProto: req.get('x-forwarded-proto'),
      encrypted: Boolean((req.socket as { encrypted?: boolean }).encrypted),
    });
    if (!ok) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
  const config = () => sessionConfig(process.env);
  const notSetUp = (res: Response) =>
    res.status(503).json({
      error:
        'Signing in on this website is not set up: the server needs the Google client id, client secret and session secret (the names are in .env.example).',
    });
  const current = (req: Request, cfg: SessionConfig) =>
    unseal(readCookie(req.headers.cookie, SESSION_COOKIE), cfg.secret);
  const userOf = (s: GoogleIdentity) => ({ sub: s.sub, email: s.email, name: s.name });
  const accessOf = (body: GoogleTokenAnswer) => ({
    accessToken: body.access_token,
    expiresAt: Date.now() + Math.max(60, Number(body.expires_in) || 3600) * 1000,
  });
  const unreachable = (res: Response, err: unknown) => {
    console.error('Google token call failed:', err);
    res.status(502).json({ error: 'Could not reach Google. Please try again.' });
  };

  app.get('/api/session', limit, sameSite, (req, res) => {
    const cfg = config();
    if (!cfg) return res.json({ configured: false, user: null });
    const s = current(req, cfg);
    res.json({ configured: true, user: s ? userOf(s) : null });
  });

  app.post('/api/session/google', limit, sameSite, async (req, res) => {
    const cfg = config();
    if (!cfg) return notSetUp(res);
    const code = req.body?.code;
    if (typeof code !== 'string' || !code || code.length > 2048)
      return res.status(400).json({ error: 'The sign-in code is missing' });
    try {
      const { status, body } = await googleToken(fetchImpl, {
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: 'postmessage',
        grant_type: 'authorization_code',
      });
      if (status !== 200 || !body.access_token) {
        const reason = googleErrorCode(body.error);
        console.warn('Google refused the sign-in code:', status, reason);
        return res
          .status(401)
          .json({ error: googleRefusalMessage(reason, 'sign-in', cfg), google: reason });
      }
      const checked = checkIdToken(
        decodeJwtPayload(body.id_token),
        cfg.clientId,
        Math.floor(Date.now() / 1000)
      );
      if ('reason' in checked) return res.status(401).json({ error: checked.reason });
      if (!grantsDrive(body.scope))
        return res.status(403).json({
          error:
            "Tick the Google Drive box when you sign in: the website reads your desktop's copy through it.",
          code: 'drive-scope',
        });
      // Without a refresh token the session could not outlive this hour; Google
      // gives one again only when asked to show its consent screen.
      if (!body.refresh_token)
        return res
          .status(409)
          .json({ error: 'Google did not grant lasting access.', code: 'needs-consent' });
      const session: WebSession = {
        v: 1,
        ...checked.identity,
        refreshToken: body.refresh_token,
        issuedAt: Date.now(),
      };
      res.setHeader('Set-Cookie', sessionCookie(seal(session, cfg.secret)));
      res.json({ user: userOf(session), ...accessOf(body) });
    } catch (err) {
      unreachable(res, err);
    }
  });

  app.post('/api/session/token', limit, sameSite, async (req, res) => {
    const cfg = config();
    if (!cfg) return notSetUp(res);
    const s = current(req, cfg);
    if (!s) return res.status(401).json({ error: 'Not signed in', signedOut: true });
    try {
      const { status, body } = await googleToken(fetchImpl, {
        refresh_token: s.refreshToken,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        grant_type: 'refresh_token',
      });
      if (status === 400 && body.error === 'invalid_grant') {
        // Revoked, or unused for six months: the session is over.
        res.setHeader('Set-Cookie', clearedSessionCookie());
        return res
          .status(401)
          .json({ error: 'Your Google sign-in has ended. Sign in again.', signedOut: true });
      }
      if (status !== 200 || !body.access_token) {
        const reason = googleErrorCode(body.error);
        console.warn('Google refused to refresh the Drive token:', status, reason);
        return res
          .status(502)
          .json({ error: googleRefusalMessage(reason, 'token', cfg), google: reason });
      }
      res.json({ user: userOf(s), ...accessOf(body) });
    } catch (err) {
      unreachable(res, err);
    }
  });

  app.post('/api/session/logout', limit, sameSite, (_req, res) => {
    res.setHeader('Set-Cookie', clearedSessionCookie());
    res.json({ ok: true });
  });
}

/**
 * Desktop: answers a request whose browser could not start (lib/scraperErrors.ts) with 503 and the reason, so the
 * refresh behind it ends as failed at once; false for any other error, which the route handles as before.
 */
function answerScraperUnavailable(res: Response, e: unknown): boolean {
  if (!isScraperUnavailable(e)) return false;
  console.warn(e.message);
  if (!res.headersSent)
    res.status(SCRAPER_UNAVAILABLE_STATUS).json({ error: e.message, scraperUnavailable: true });
  return true;
}

/**
 * Prices every (set, source) pair with the browser scraper, one at a time so a
 * shop sees a person-paced stream of page loads rather than a burst. Shapes the
 * result exactly like the Gemini path, so the client cannot tell them apart.
 */
async function scrapeSourcesWithBrowser(
  scraper: PriceScraper,
  setNumbers: string[],
  sources: any[],
  rates: Rates
): Promise<Record<string, Record<string, unknown>>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const setNumber of setNumbers) {
    out[setNumber] = {};
    for (const s of sources) {
      if (typeof s?.urlTemplate !== 'string' || typeof s?.id !== 'string') continue;
      const url = s.urlTemplate.replace('{setNumber}', setNumber);
      // Same guard as the web fetch path. The browser follows redirects, so
      // this only vets the first hop; acceptable because the desktop scraper
      // runs on the owner's own machine against their own configured sources.
      try {
        await assertSafeOutboundUrl(url);
      } catch (e: any) {
        console.warn(`Skipping source ${s.id}:`, e?.message || e);
        continue;
      }
      const r = await scraper
        .scrapePrice({ id: s.id, urlTemplate: s.urlTemplate, scraper: s.scraper }, setNumber)
        .catch((e) => {
          // No browser: every other source would fail too, so the whole request does.
          if (isScraperUnavailable(e)) throw e;
          console.warn(`Browser scrape failed for ${s.id} / ${setNumber}:`, e?.message || e);
          return null;
        });
      if (!r) continue;
      const priceEur = r.price / (rates[s.currency] || 1);
      out[setNumber][s.id] = {
        price: r.price,
        priceHuf: Math.round(priceEur * rates.HUF),
        priceEur,
        store: typeof s.name === 'string' ? s.name : s.id,
        url: r.url || url,
        // The client names and pictures a set from these when LEGO.com and
        // Brickset have nothing for it (promotional items such as 633412).
        ...(r.title ? { title: r.title.slice(0, 300) } : {}),
        ...(r.image && /^https?:\/\//.test(r.image) ? { image: r.image.slice(0, 1000) } : {}),
      };
    }
  }
  return out;
}

/**
 * The market prices of each set from each source, as POST /api/prices-batch
 * answers them: `{ [setNumber]: { exchangeRate, [sourceId]: PriceQuote } }`.
 * With a scraper the shop pages are read in its browser and Gemini is never
 * called; without one (the website) they go to one batched Gemini call. The
 * caller validates the lists. Throws a scraperUnavailable error when the
 * browser did not start, and Gemini's rate-limit error on the web.
 */
export async function batchMarketPrices(
  setNumbers: string[],
  sources: {
    id: string;
    urlTemplate: string;
    currency: string;
    name?: string;
    scraper?: unknown;
  }[],
  options: { scraper?: PriceScraper; shops?: BuiltInShops; alzaMemory?: AlzaMemory } = {}
): Promise<Record<string, Record<string, unknown>>> {
  const rates = await getRates();
  const hufRate = rates.HUF;

  const blSources = sources.filter((s) => BRICKLINK_SOURCE_IDS.includes(s.id));
  const geminiSources = sources.filter(isRecipeSource);
  // The built-in shops (kocka.hu, kockaaruhaz.hu, Tesco) run beside the other
  // sources; they never throw. Tesco is there only when the scraper has a
  // fresh browser session (createBuiltInShops).
  const shopRun = builtInQuotes(
    sources,
    setNumbers,
    rates,
    options.shops ?? createBuiltInShops(options.scraper, { alzaMemory: options.alzaMemory })
  );

  const result: Record<string, Record<string, unknown>> = {};
  for (const setNumber of setNumbers) result[setNumber] = { exchangeRate: hufRate };

  // 1a. Desktop app: a local browser reads each source page instead of Gemini.
  if (geminiSources.length > 0 && options.scraper) {
    const scraped = await scrapeSourcesWithBrowser(
      options.scraper,
      setNumbers,
      geminiSources,
      rates
    );
    for (const setNumber of setNumbers) Object.assign(result[setNumber], scraped[setNumber]);
  }

  // 1b. Web: non-BrickLink sources via a single batched Gemini call.
  if (geminiSources.length > 0 && !options.scraper) {
    const expectedJsonFormat: Record<string, Record<string, { price: number; store: string }>> = {};
    let prompt = `Find the current lowest market prices for the following Lego sets across the listed sources.\n`;
    for (const setNumber of setNumbers) {
      prompt += `\nSet Number: ${setNumber}\nSources:\n`;
      expectedJsonFormat[setNumber] = {};
      for (const s of geminiSources) {
        prompt += `- "${s.id}": ${s.urlTemplate.replace('{setNumber}', setNumber)} (Expected currency: ${s.currency})\n`;
        expectedJsonFormat[setNumber][s.id] = {
          price: 0,
          store: `string (name of the specific store)`,
        };
      }
    }
    prompt += `\nReturn ONLY a JSON object mapping each setNumber to its sources in this exact format:\n${JSON.stringify(expectedJsonFormat, null, 2)}`;

    const text = await callGeminiWithFallback({
      prompt,
      config: { tools: [{ googleSearch: {} }] },
      timeoutMs: 25000, // Give it a bit more time for batch
      logLabel: 'prices-batch',
      accept: isParseableJson,
    });

    const json = extractJson(text);
    const parsedBatch = json ? JSON.parse(json) : {};
    for (const setNumber of setNumbers) {
      const parsed = parsedBatch[setNumber];
      if (!parsed) continue;
      for (const s of geminiSources) {
        const originalPrice = parsed[s.id]?.price;
        if (originalPrice) {
          const sourceRate = rates[s.currency] || 1;
          const priceInEur = originalPrice / sourceRate;
          result[setNumber][s.id] = {
            price: originalPrice,
            store: parsed[s.id].store,
            priceHuf: Math.round(priceInEur * hufRate),
            priceEur: priceInEur,
            url: s.urlTemplate.replace('{setNumber}', setNumber),
          };
        }
      }
    }
  }

  // 2. BrickLink sources: scrape the price guide per set, with bounded
  // concurrency so a large batch cannot open one socket per set at once.
  if (blSources.length > 0) {
    await mapWithConcurrency(setNumbers, OUTBOUND_CONCURRENCY, async (setNumber) => {
      const bl = await fetchBrickLinkPrices(setNumber, rates);
      if (!bl) return;
      for (const s of blSources) {
        const url = s.urlTemplate.replace('{setNumber}', setNumber);
        if (s.id === 'bricklink' && bl.cheapestHuf != null) {
          result[setNumber]['bricklink'] = {
            price: Math.round((bl.cheapestHuf / hufRate) * 100) / 100,
            priceHuf: bl.cheapestHuf,
            priceEur: bl.cheapestHuf / hufRate,
            store: bl.cheapestCondition || 'BrickLink',
            url,
          };
        }
      }
    });
  }

  // 3. The built-in shops, started above.
  const shopQuotesBySet = await shopRun;
  for (const setNumber of setNumbers) Object.assign(result[setNumber], shopQuotesBySet[setNumber]);

  return result;
}

/** Registers all /api routes (plus the JSON body parser) onto an Express app. */
export function registerApiRoutes(app: Express, options: ApiOptions = {}): void {
  app.use(express.json({ limit: '64kb' }));

  // Baseline limit for every /api route, then a much tighter bucket on the
  // handlers that can trigger a Gemini call or a burst of outbound scrapes.
  const limited = options.rateLimit !== false;
  const generalLimit = limited
    ? rateLimit({ windowMs: 60_000, max: 120, name: 'general' })
    : noLimit;
  const expensiveLimit = limited
    ? rateLimit({ windowMs: 60_000, max: 12, name: 'expensive' })
    : noLimit;

  app.use('/api', generalLimit);

  // Desktop only: page HTML via the local browser. When present it replaces
  // every Gemini fallback in the set-details, image and minifigure routes, so
  // the desktop app looks sets up without spending AI tokens.
  const browserHtml: HtmlFetcher | null = options.scraper?.fetchPageHtml
    ? (url) => options.scraper!.fetchPageHtml!(url)
    : null;

  // Tesco needs the desktop's fresh browser session (lib/tesco.ts), so a
  // server without one (the website) leaves it out and never asks the shop.
  const builtInShops = createBuiltInShops(options.scraper, { alzaMemory: options.alzaMemory });

  // API Route: Fetch Minifigure Series Items. `?auto=1` marks the app's own
  // check of a series that has no figures yet, which never spends Gemini quota.
  app.get('/api/minifigures/:setNumber', expensiveLimit, async (req, res) => {
    const { setNumber } = req.params;
    const auto = req.query.auto === '1';
    if (!isValidSetNumber(setNumber)) {
      return res.status(400).json({ error: 'setNumber must be alphanumeric, max 20 chars' });
    }
    try {
      // 1-2. Brickset's set search (a series' figures), else its minifigs-in-set
      // page; 3a. on the desktop, the same Brickset pages through the local browser.
      let results: MinifigureInfo[] = browserHtml
        ? await minifiguresViaBrowser(setNumber, browserHtml)
        : await scrapeMinifigures(setNumber, axiosHtml);

      // 3b. Web: Gemini search if still empty, when the user asked.
      if (results.length === 0 && !browserHtml && !auto && process.env.GEMINI_API_KEY) {
        console.log('Scraping minifigures failed, attempting Gemini Search fallback...');
        const prompt = `Find all the minifigures or characters included in Lego set ${setNumber}. Prioritize searching jaysbrickblog.com and brickfanatics.com, or other reputable lego news sites. Return a JSON object with this exact shape: { "figures": [{ "id": "string (create a short distinct id, e.g. fig1)", "name": "string", "image": "string (direct image url or null)" }] } Return ONLY the JSON object.`;
        try {
          const text = await callGeminiWithFallback({
            prompt,
            config: { tools: [{ googleSearch: {} }], responseMimeType: 'application/json' },
            logLabel: 'minifigures',
            accept: (t) => {
              try {
                const parsed = JSON.parse(t || '{}');
                return Array.isArray(parsed.figures) && parsed.figures.length > 0;
              } catch {
                return false;
              }
            },
          });
          const parsed = JSON.parse(text);
          if (Array.isArray(parsed.figures)) results = parsed.figures;
        } catch (e) {
          console.warn('Gemini minifigures fallback failed', e);
        }
      }

      res.json({ figures: results });
    } catch (error) {
      if (answerScraperUnavailable(res, error)) return;
      console.error('Error fetching minifigures:', error);
      res.status(500).json({ error: 'Failed to fetch minifigures' });
    }
  });

  // API Route: Batch fetch product images. Tries cheerio scraping per set
  // first (cheap and reliable), and only falls back to Gemini/AI search for the
  // sets that could not be scraped.
  app.post('/api/batch-images', expensiveLimit, async (req, res) => {
    const { setNumbers } = req.body;

    if (!setNumbers || !Array.isArray(setNumbers) || setNumbers.length === 0) {
      return res.status(400).json({ error: 'No set numbers provided' });
    }
    if (setNumbers.length > MAX_SET_NUMBERS) {
      return res.status(400).json({ error: `At most ${MAX_SET_NUMBERS} set numbers per request` });
    }
    if (!setNumbers.every(isValidSetNumber)) {
      return res.status(400).json({ error: 'setNumbers must be alphanumeric, max 20 chars' });
    }

    const results: Record<string, string> = {};

    try {
      // 1. Scrape each set's image with cheerio first, bounded concurrency;
      // 2a. on the desktop, the misses through the local browser, one at a time.
      const missing = await scrapeSetImages(setNumbers as string[], browserHtml, results);

      // 2b. Web: Gemini fallback only for the sets scraping could not resolve.
      if (missing.length > 0 && !browserHtml && process.env.GEMINI_API_KEY) {
        console.log(
          `Scraping found ${Object.keys(results).length}/${setNumbers.length} images; querying Gemini for ${missing.length} missing.`
        );
        const queryList = missing.map((n) => `"Lego ${n}"`).join(', ');
        const prompt = `Find the main high-quality product image URL for the following Lego sets: ${queryList}.
Return ONLY a JSON object mapping each set number to its image URL. Example format: { "75192": "https://example.com/image1.jpg", "10294": "https://example.com/image2.png" }. Use the googleSearch tool to perform standard Google searches. Find direct image links if possible (e.g., from retailer sites, wikis, or brickset). Ensure the URLs are absolute.`;

        try {
          const text = await callGeminiWithFallback({
            prompt,
            config: { tools: [{ googleSearch: {} }], responseMimeType: 'application/json' },
            logLabel: 'batch-images',
            accept: isParseableJson,
          });
          const json = extractJson(text);
          if (json) {
            const aiMap = JSON.parse(json);
            for (const n of missing) {
              if (aiMap[n]) results[n] = aiMap[n];
            }
          }
        } catch (e: any) {
          // Keep the scraped results even if the AI fallback is rate-limited/fails.
          console.warn('Gemini batch-images fallback failed:', e?.message || e);
        }
      }

      res.json(results);
    } catch (error: any) {
      if (answerScraperUnavailable(res, error)) return;
      console.error('Batch image search error:', error);
      // Return whatever was scraped so far rather than dropping everything.
      res.status(200).json(results);
    }
  });

  // API Route: Proxy image to bypass CORS
  app.get('/api/proxy-image', async (req, res) => {
    const transparentPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    // Failures get a short TTL: these were previously cached for a year, so a
    // transient upstream blip pinned a blank image for every future visitor.
    const sendTransparent = () => {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(Buffer.from(transparentPngBase64, 'base64'));
    };

    try {
      let imageUrl = req.query.url as string;
      if (!imageUrl) {
        return res.status(400).send('URL is required');
      }

      if (imageUrl.startsWith('//')) {
        imageUrl = 'https:' + imageUrl;
      } else if (imageUrl.startsWith('/')) {
        imageUrl = 'https://www.lego.com' + imageUrl;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(imageUrl);
      } catch {
        return res.status(400).send('Invalid URL');
      }
      if (!isAllowedImageUrl(parsedUrl)) {
        console.warn('Image proxy blocked disallowed host:', parsedUrl.hostname);
        return res.status(403).send('Host not allowed');
      }

      // redirect: 'manual' because the allowlist above only validates the
      // initial URL; with 'follow' an open redirect on an allowed host would
      // walk straight past it. Any 3xx is re-validated before being followed.
      const MAX_HOPS = 3;
      let response: globalThis.Response | null = null;
      let currentUrl = imageUrl;

      for (let hop = 0; hop <= MAX_HOPS; hop++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          response = await fetch(currentUrl, {
            redirect: 'manual',
            signal: controller.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
              Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
              Referer: 'https://www.lego.com/',
            },
          });
        } finally {
          clearTimeout(timer);
        }

        if (response.status < 300 || response.status >= 400) break;

        const location = response.headers.get('location');
        if (!location) break;
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, currentUrl);
        } catch {
          return res.status(400).send('Invalid redirect target');
        }
        if (!isAllowedImageUrl(nextUrl)) {
          console.warn('Image proxy blocked redirect to disallowed host:', nextUrl.hostname);
          return res.status(403).send('Host not allowed');
        }
        currentUrl = nextUrl.toString();
        if (hop === MAX_HOPS) return res.status(508).send('Too many redirects');
      }

      if (!response || !response.ok) {
        console.error('Image proxy fetch error:', response?.status, response?.statusText, imageUrl);
        return sendTransparent();
      }

      const contentType = response.headers.get('content-type');
      // SVG is scriptable and this is served same-origin, so an allowlisted
      // host serving image/svg+xml would otherwise be a stored-XSS vector.
      if (!contentType || !contentType.startsWith('image/') || contentType.includes('svg')) {
        console.warn('Image proxy blocked content-type:', contentType, imageUrl);
        return res.status(415).send('Not a supported image type');
      }

      const declaredLength = Number(response.headers.get('content-length') || 0);
      const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
      if (declaredLength > MAX_IMAGE_BYTES) {
        return res.status(413).send('Image too large');
      }

      const arrayBuffer = await response.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_IMAGE_BYTES) {
        return res.status(413).send('Image too large');
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=31536000');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(Buffer.from(arrayBuffer));
    } catch (error) {
      console.error('Image proxy error:', error);
      return sendTransparent();
    }
  });

  // API Route: Fetch Lego Set Info
  app.get('/api/lego/:setNumber', expensiveLimit, async (req, res) => {
    const { setNumber } = req.params;
    const skipImage = req.query.skipImage === 'true';
    // A set that has its theme already asks for no Brickset page just for it.
    const needTheme = req.query.skipTheme !== 'true';

    if (!isValidSetNumber(setNumber)) {
      return res.status(400).json({ error: 'setNumber must be alphanumeric, max 20 chars' });
    }

    const legoUrlHuf = `https://www.lego.com/hu-hu/product/${setNumber}`;
    // Express 4 does not catch an async handler's rejection: unanswered, the
    // request would hang and the process log an unhandled rejection.
    const lookupFailed = (e: unknown) => {
      if (answerScraperUnavailable(res, e)) return;
      console.error(`Set info lookup failed for ${setNumber}:`, e);
      res
        .status(500)
        .json({ error: `Set info lookup failed: ${(e as Error)?.message || String(e)}` });
    };

    // The theme alone, for a set already added (the page's backfill): no name, price or image.
    if (req.query.themeOnly === 'true') {
      try {
        const theme = await scrapeSetTheme(setNumber, browserHtml);
        if (theme) return res.json({ theme });
        // 404 only for a read that was made: the page names no theme, or Brickset has no such set.
        return res.status(404).json({ error: `No theme was found for set ${setNumber}.` });
      } catch (e) {
        // A read that could not be made (throttled, timed out, 5xx) is not "no theme": 502, which
        // the page's backfill counts as an error (asked again in an hour, the batch stops).
        if (e instanceof ThemeReadFailed) {
          console.warn(`Theme read failed for ${setNumber}: ${e.message}`);
          return res.status(502).json({ error: e.message });
        }
        return lookupFailed(e);
      }
    }

    // 1-3a. Desktop: LEGO.com in the local browser first, Brickset for gaps,
    // no AI (setDetailsViaBrowser).
    if (browserHtml) {
      let details: SetDetails | null;
      try {
        details = await setDetailsViaBrowser(setNumber, skipImage, browserHtml, needTheme);
      } catch (e) {
        return lookupFailed(e);
      }
      if (details) {
        console.log(`Set info fetched for ${setNumber}:`, details);
        return res.json(details);
      }
      return res
        .status(404)
        .json({ error: `Set ${setNumber} was not found on Brickset or LEGO.com.` });
    }

    // 1-2. Web: Brickset, then LEGO.com, by plain request (LEGO.com often
    // blocks or renders its price client-side, hence Brickset first there).
    let info: Awaited<ReturnType<typeof scrapeLegoInfo>>;
    try {
      info = await scrapeLegoInfo(setNumber, skipImage, axiosHtml);
    } catch (e) {
      return lookupFailed(e);
    }
    if (info.result) {
      console.log(`Set info fetched for ${setNumber}:`, info.result);
      return res.json(info.result);
    }
    // The best name and image seen, for the fallback below.
    const fallbackName = info.name;
    const fallbackImage = info.image;
    const fallbackTheme = info.theme ?? '';

    // 3b. Web: Gemini search.
    console.warn(
      `Scraping Brickset and LEGO.com failed for ${setNumber}, attempting Gemini Search fallback...`
    );
    try {
      const imagePrompt = skipImage ? '' : 'and the main product image URL. ';
      const imageJsonFormat = skipImage ? '' : ', "imageUrl": "string"';
      // Last resort for the theme, after Brickset and LEGO.com could not be read (LT.THEME-AUTO):
      // the name the official lego.com product page shows next to the set number, no subtheme.
      const themePrompt = needTheme
        ? 'and the LEGO theme the official lego.com product page lists it under (for example "Star Wars", "Technic", "Icons", "Ideas"; an empty string if you are not sure). '
        : '';
      const themeJsonFormat = needTheme ? ', "theme": "string"' : '';
      const prompt = `Search for Lego set ${setNumber}. ALWAYS find the official ENGLISH name, current HUF price, ${imagePrompt}${themePrompt}If it's an unreleased set or not on lego.com, prioritize searching jaysbrickblog.com and brickfanatics.com to find information such as price (convert USD/EUR to HUF roughly), image, and release date. If you get the info from an unofficial source like jaysbrickblog or brickfanatics, set 'isTemporary' to true. Return ONLY a JSON object: { "name": "string", "priceHuf": 1234${imageJsonFormat}${themeJsonFormat}, "isTemporary": boolean, "releaseDate": "string | null" }.`;

      const text = await callGeminiWithFallback({
        prompt,
        config: { tools: [{ googleSearch: {} }] },
        logLabel: 'lego-info',
        accept: isParseableJson,
      });

      const json = extractJson(text);
      if (!json) throw new Error('Could not parse Gemini response');
      const data = JSON.parse(json);
      // A theme a page was read for beats Gemini's.
      const theme = needTheme ? fallbackTheme || canonicalTheme(data.theme) : '';
      res.json({
        name: data.name || fallbackName || `Lego Set ${setNumber}`,
        priceHuf: data.priceHuf,
        image: data.imageUrl || fallbackImage,
        url: legoUrlHuf,
        isTemporary: data.isTemporary || false,
        releaseDate: data.releaseDate || null,
        ...(theme ? { theme } : {}),
      });
    } catch (fallbackError: any) {
      console.error('Gemini failed:', fallbackError);
      if (fallbackError?.isRateLimit) {
        return res
          .status(429)
          .json({ error: 'Rate limit exceeded.', retryAfter: fallbackError.retryAfter });
      }
      res.status(500).json({
        error:
          'Failed to fetch LEGO set info from all sources. Make sure your GEMINI_API_KEY is valid.',
      });
    }
  });

  // API Route: Fetch prices dynamically based on sources for MULTIPLE SETS
  app.post('/api/prices-batch', expensiveLimit, async (req, res) => {
    const { setNumbers, sources } = req.body;

    if (!sources || !Array.isArray(sources) || sources.length === 0) {
      return res.status(400).json({ error: 'No price sources provided' });
    }
    if (!setNumbers || !Array.isArray(setNumbers) || setNumbers.length === 0) {
      return res.status(400).json({ error: 'No set numbers provided' });
    }
    if (sources.length > MAX_SOURCES) {
      return res.status(400).json({ error: `At most ${MAX_SOURCES} sources per request` });
    }
    if (setNumbers.length > MAX_SET_NUMBERS) {
      return res.status(400).json({ error: `At most ${MAX_SET_NUMBERS} set numbers per request` });
    }
    if (!setNumbers.every(isValidSetNumber)) {
      return res.status(400).json({ error: 'setNumbers must be alphanumeric, max 20 chars' });
    }

    try {
      res.json(
        await batchMarketPrices(setNumbers, sources, {
          scraper: options.scraper,
          shops: builtInShops,
        })
      );
    } catch (error: any) {
      if (answerScraperUnavailable(res, error)) return;
      console.error('Batch Price Error:', error);
      if (error?.isRateLimit) {
        return res
          .status(429)
          .json({ error: 'Rate limit exceeded.', retryAfter: error.retryAfter });
      }
      res.status(500).json({
        error: 'Failed to fetch batch market prices. Make sure your GEMINI_API_KEY is valid.',
        details: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // API Route: Fetch prices dynamically based on sources
  app.post('/api/prices/:setNumber', expensiveLimit, async (req, res) => {
    const { setNumber } = req.params;
    const { sources } = req.body;

    if (!sources || !Array.isArray(sources) || sources.length === 0) {
      return res.status(400).json({ error: 'No price sources provided' });
    }
    if (sources.length > MAX_SOURCES) {
      return res.status(400).json({ error: `At most ${MAX_SOURCES} sources per request` });
    }
    if (!isValidSetNumber(setNumber)) {
      return res.status(400).json({ error: 'setNumber must be alphanumeric, max 20 chars' });
    }

    try {
      const rates = await getRates();
      const hufRate = rates.HUF;

      const blSources = sources.filter((s: any) => BRICKLINK_SOURCE_IDS.includes(s.id));
      const geminiSources = sources.filter(isRecipeSource);
      // The built-in shops run beside the other sources; they never throw.
      const shopRun = builtInQuotes(sources, [setNumber], rates, builtInShops);

      const responseData: any = { exchangeRate: hufRate };

      // 1a. Desktop app: a local browser reads each source page instead of Gemini.
      if (geminiSources.length > 0 && options.scraper) {
        const scraped = await scrapeSourcesWithBrowser(
          options.scraper,
          [setNumber],
          geminiSources,
          rates
        );
        Object.assign(responseData, scraped[setNumber]);
      }

      // 1b. Web: non-BrickLink sources, scraped locally where possible, then Gemini.
      if (geminiSources.length > 0 && !options.scraper) {
        const expectedJsonFormat = geminiSources.reduce((acc: any, s: any) => {
          acc[s.id] = { price: 0, store: `string (name of the specific store)` };
          return acc;
        }, {});

        // Price sources are user-configurable, so this URL is caller-controlled
        // and must be treated as hostile: validate scheme/host (incl. resolved
        // IP) before fetching, refuse redirects so a 302 cannot walk past that
        // check, and cap the body so cheerio is not handed an arbitrary blob.
        const fetchHTML = async (url: string) => {
          try {
            await assertSafeOutboundUrl(url);
            const r = await axios.get(url, {
              headers: getCommonHeaders(),
              timeout: 6000,
              maxRedirects: 0,
              maxContentLength: 5 * 1024 * 1024,
              maxBodyLength: 5 * 1024 * 1024,
              validateStatus: (s) => s >= 200 && s < 300,
            });
            const $ = cheerio.load(r.data);
            $('script, style, svg, noscript, header, footer').remove();
            return $('body').text().replace(/\s+/g, ' ').substring(0, 30000);
          } catch (e: any) {
            console.warn(`Price-source fetch skipped for ${url}:`, e?.message || e);
            return null;
          }
        };

        const sourceHtmlMap: any = {};
        await mapWithConcurrency(geminiSources as any[], OUTBOUND_CONCURRENCY, async (s) => {
          const url = s.urlTemplate.replace('{setNumber}', setNumber);
          sourceHtmlMap[s.id] = await fetchHTML(url);
        });

        let prompt = `Find the current lowest price for Lego set ${setNumber} on the following sources:\n`;
        let needsGoogleSearch = false;
        for (const s of geminiSources) {
          prompt += `- "${s.id}": ${s.urlTemplate.replace('{setNumber}', setNumber)} (Expected currency: ${s.currency})\n`;
          if (sourceHtmlMap[s.id]) {
            prompt += `  Extracted webpage text for ${s.id} (use this to find the price):\n  """${sourceHtmlMap[s.id]}"""\n\n`;
          } else {
            prompt += `  (Could not fetch webpage locally. Use googleSearch to find the price for this source. Ensure you don't hallucinate prices.)\n\n`;
            needsGoogleSearch = true;
          }
        }
        prompt += `Return ONLY a JSON object in this exact format:\n${JSON.stringify(expectedJsonFormat, null, 2)}`;

        const config: any = {};
        if (needsGoogleSearch) {
          config.tools = [{ googleSearch: {} }];
        }

        const text = await callGeminiWithFallback({
          prompt,
          config,
          logLabel: 'prices',
          accept: isParseableJson,
        });

        const json = extractJson(text);
        const data = json ? JSON.parse(json) : {};
        for (const s of geminiSources) {
          if (data[s.id]) {
            const p = data[s.id].price;
            const sourceRate = rates[s.currency] || 1;
            const priceEur = p / sourceRate;
            const priceHuf = priceEur * hufRate;
            responseData[s.id] = {
              price: p,
              priceHuf,
              priceEur,
              store: data[s.id].store,
              url: s.urlTemplate.replace('{setNumber}', setNumber),
            };
          }
        }
      }

      // 2. BrickLink: scrape the server-rendered price guide, bypassing Gemini.
      if (blSources.length > 0) {
        const bl = await fetchBrickLinkPrices(setNumber, rates);
        if (bl) {
          for (const s of blSources) {
            const url = s.urlTemplate.replace('{setNumber}', setNumber);
            if (s.id === 'bricklink' && bl.cheapestHuf != null) {
              responseData['bricklink'] = {
                price: Math.round((bl.cheapestHuf / hufRate) * 100) / 100,
                priceHuf: bl.cheapestHuf,
                priceEur: bl.cheapestHuf / hufRate,
                store: bl.cheapestCondition || 'BrickLink',
                url,
              };
            }
          }
        }
      }

      // 3. The built-in shops, started above.
      Object.assign(responseData, (await shopRun)[setNumber]);

      res.json(responseData);
    } catch (error: any) {
      if (answerScraperUnavailable(res, error)) return;
      console.error('Error fetching market prices:', error);
      if (error?.isRateLimit) {
        return res
          .status(429)
          .json({ error: 'Rate limit exceeded.', retryAfter: error.retryAfter });
      }
      res.status(500).json({
        error: 'Failed to fetch market prices. Make sure your GEMINI_API_KEY is valid.',
        details: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // API Route: the sets on LEGO.com's "last chance to buy" page (retiring
  // soon). The browser cannot read lego.com across origins, so the server
  // reads it: robots.txt first, then every page of the listing one at a time,
  // at most one read every few hours (cached; on Vercel per instance, plus the
  // CDN through Cache-Control). A refusal or a bot wall is reported as 502 and
  // never worked around; the read is not retried for an hour.
  const lastChanceFetcher: LastChanceFetcher =
    options.lastChanceFetcher ??
    (async (url) => {
      const r = await axios.get<string>(url, {
        headers: { 'User-Agent': LAST_CHANCE_USER_AGENT, Accept: 'text/html,text/plain' },
        timeout: 20_000,
        maxRedirects: 0,
        responseType: 'text',
        transformResponse: (d) => d,
        validateStatus: () => true,
      });
      return { status: r.status, body: typeof r.data === 'string' ? r.data : '' };
    });
  const lastChance = createLastChanceCache(() => readLastChance(lastChanceFetcher));
  // Which commit this deployment was built from (LT.REFRESH-STRIP.429), so a deployed website can be
  // checked against origin/main and an installed copy's own bundle against its server. Vercel sets the
  // variable; a local server answers null. Never cached: the point is the current answer.
  app.get('/api/version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ commit: commitFromEnv(process.env) });
  });
  // LT.SCANNER.MAKE: the Scanner's automatic update. A box code the page's table lacks makes it ask here (at most once
  // an hour per device, see src/lib/scannerTable.ts); this reads le0pard/lego-scanner and littleGex/minifig-scanner on
  // GitHub and answers only the codes both list for the same figure (the report's rule: two sources agree). The page
  // adds the new ones to the account's table in Firestore. Fixed addresses, no key, no caller-supplied URL.
  const minifigGet = options.minifigSourcesGetter ?? axiosTextGetter;
  let minifigCache: { at: number; ok: boolean; body: unknown } | null = null;
  app.get('/api/minifig-codes/sources', expensiveLimit, async (_req, res) => {
    const now = Date.now();
    const ttl = minifigCache?.ok ? MINIFIG_SOURCES_TTL_MS : MINIFIG_SOURCES_FAIL_MS;
    if (!minifigCache || now - minifigCache.at >= ttl) {
      try {
        const checkedAt = new Date(now).toISOString();
        const read = await readMinifigSources(minifigGet, checkedAt);
        const series = combineSources(read.le0pard, read.littleGex, 'agreed');
        if (read.problems.length > 0)
          console.warn('Minifig code sources not fully read:', read.problems.join('; '));
        const ok = read.le0pard.length > 0 && read.littleGex.length > 0;
        minifigCache = { at: now, ok, body: { checkedAt, series, problems: read.problems } };
      } catch (error) {
        console.error('Error reading the minifig code sources:', error);
        minifigCache = { at: now, ok: false, body: { error: 'Could not read the code sources' } };
      }
    }
    const body = minifigCache.body as { error?: string; series?: unknown[] };
    if (body.error || !minifigCache.ok) {
      res.setHeader('Cache-Control', 'no-store');
      return res
        .status(502)
        .json(body.error ? body : { ...body, error: 'The code sources could not both be read' });
    }
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.json(body);
  });

  app.get('/api/last-chance', async (_req, res) => {
    try {
      const { setNumbers, readAt } = await lastChance.get();
      res.setHeader(
        'Cache-Control',
        `public, max-age=600, s-maxage=${Math.floor(LAST_CHANCE_TTL_MS / 1000)}`
      );
      res.json({ setNumbers, readAt });
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      if (error instanceof LastChanceRefused) {
        console.warn('Last-chance page not read:', error.message);
        return res.status(502).json({ error: error.message });
      }
      console.error('Error reading the last-chance page:', error);
      res.status(502).json({ error: 'Could not read the last-chance page' });
    }
  });

  // API Route: Fetch latest exchange rates
  app.get('/api/exchange-rates', async (_req, res) => {
    try {
      const rates = await getRates();
      res.json({ rates });
    } catch (error) {
      console.error('Error fetching exchange rates:', error);
      res.status(500).json({ error: 'Failed to fetch exchange rates' });
    }
  });

  // API Route: Fetch historical exchange rate
  app.get('/api/exchange-rate/:date', async (req, res) => {
    const { date } = req.params;
    if (!isValidIsoDate(date)) {
      return res.status(400).json({ error: 'date must be a valid YYYY-MM-DD value' });
    }
    try {
      const rates = await getRates(date);
      res.json({ rates });
    } catch (error) {
      console.error('Error fetching historical exchange rate:', error);
      res.status(500).json({ error: 'Failed to fetch historical exchange rate' });
    }
  });

  // API Route: Teach a price source (desktop app only).
  //
  // Captures the source's search page for a few sample sets with the local
  // browser, asks Gemini for a declarative recipe, and test-runs it on the
  // same pages. Nothing is saved here: the client shows the test results and
  // stores the recipe on the source only if the user accepts it. The web
  // deployment has no browser, so the route answers 404 there.
  app.post('/api/teach-source', expensiveLimit, async (req, res) => {
    const scraper = options.scraper;
    if (!scraper?.capturePage || !scraper.testRecipe) {
      return res
        .status(404)
        .json({ error: 'Teaching sources is available in the desktop app only' });
    }
    const { source, setNumbers } = req.body ?? {};
    if (
      !source ||
      typeof source.name !== 'string' ||
      typeof source.currency !== 'string' ||
      typeof source.urlTemplate !== 'string' ||
      !source.urlTemplate.includes('{setNumber}') ||
      source.urlTemplate.length > 500
    ) {
      return res.status(400).json({
        error: 'source needs a name, a currency and a URL template containing {setNumber}',
      });
    }
    if (
      !Array.isArray(setNumbers) ||
      setNumbers.length === 0 ||
      setNumbers.length > MAX_TEACH_SAMPLES ||
      !setNumbers.every(isValidSetNumber)
    ) {
      return res
        .status(400)
        .json({ error: `setNumbers must be 1-${MAX_TEACH_SAMPLES} valid set numbers` });
    }
    try {
      await assertSafeOutboundUrl(source.urlTemplate.replace('{setNumber}', setNumbers[0]));
    } catch (e: any) {
      return res.status(400).json({ error: e?.message || 'Invalid URL template' });
    }

    try {
      const result = await teachSource(
        {
          name: source.name.slice(0, 100),
          urlTemplate: source.urlTemplate,
          currency: source.currency.slice(0, 3),
        },
        setNumbers,
        {
          capture: (url, setNumber) => scraper.capturePage!(url, setNumber),
          test: (url, setNumber, recipe) => scraper.testRecipe!(url, setNumber, recipe),
          ask: (prompt) =>
            callGeminiWithFallback({
              prompt,
              config: { responseMimeType: 'application/json' },
              timeoutMs: 60_000,
              overallBudgetMs: 150_000,
              logLabel: 'teach-source',
              accept: isParseableJson,
            }),
        }
      );
      res.json(result);
    } catch (error: any) {
      if (answerScraperUnavailable(res, error)) return;
      console.error('Teaching source failed:', error);
      if (error?.isRateLimit) {
        return res.status(429).json({
          error: 'Gemini rate limit reached. Try again in a minute.',
          retryAfter: error.retryAfter,
        });
      }
      res.status(500).json({
        error: `Teaching failed. ${options.geminiKeyHint ?? DESKTOP_GEMINI_KEY_HINT}`,
      });
    }
  });

  // API Route: Published planned sets, for other applications to fetch.
  //
  // The token is the access control, exactly like a registry link. The doc is
  // written by the owner's client (usePlannedList) and is world-readable per
  // firestore.rules, so this reads it unauthenticated over the Firestore REST
  // API and strips userId before responding. CORS is open so a browser-based
  // consumer can call it too; there are no cookies or credentials to leak.
  //
  // A page on a public site calling a copy of this server on localhost first
  // asks the browser's Private Network Access preflight, answered below.
  app.options('/api/planned-sets/:token', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET');
    const asked = req.headers['access-control-request-headers'];
    if (typeof asked === 'string') res.setHeader('Access-Control-Allow-Headers', asked);
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.setHeader('Access-Control-Max-Age', '600');
    res.status(204).end();
  });
  app.get('/api/planned-sets/:token', async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    const { token } = req.params;
    if (!isValidPlannedListToken(token)) {
      return res.status(404).json({ error: 'Not found' });
    }
    const target = getFirestoreTarget();
    if (!target) {
      return res.status(503).json({ error: 'Firebase project is not configured on the server' });
    }

    const url =
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(target.projectId)}` +
      `/databases/${encodeURIComponent(target.databaseId)}/documents/plannedLists/${token}`;

    try {
      const response = await axios.get(url, {
        timeout: 8000,
        maxRedirects: 0,
        validateStatus: () => true,
      });
      if (response.status === 404) {
        return res.status(404).json({ error: 'Not found' });
      }
      if (response.status !== 200) {
        // 403 here almost always means the plannedLists rule has not been
        // synced to the Firebase store yet.
        console.error('Planned list read failed:', response.status, response.data?.error?.message);
        return res.status(502).json({ error: 'Could not read the planned list' });
      }

      const data = decodeFirestoreFields(response.data?.fields);
      const sets = Array.isArray(data.sets) ? data.sets : [];
      // The sets bought, for BrickBudget to book as expenses (absent on older lists)
      const purchases = Array.isArray(data.purchases) ? data.purchases : [];
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.json({
        title: typeof data.title === 'string' ? data.title : 'Planned sets',
        updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
        count: sets.length,
        sets,
        purchases,
      });
    } catch (error) {
      console.error('Error fetching planned list:', error);
      res.status(502).json({ error: 'Could not read the planned list' });
    }
  });

  if (options.webSession !== false)
    registerSessionRoutes(app, limited, options.sessionFetch ?? fetch);

  // Unknown /api/* paths should be JSON 404s, not the SPA HTML fallback.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Terminal error handler. Without this, malformed JSON bodies render
  // Express's default HTML error page, which includes a stack trace whenever
  // NODE_ENV is not 'production'.
  app.use('/api', (err: any, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API error:', err);
    const status = err?.status || err?.statusCode || 500;
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: status === 400 ? 'Malformed request' : 'Internal server error',
    });
  });
}
