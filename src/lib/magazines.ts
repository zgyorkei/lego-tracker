// LT.MAGAZINES.MAKE: the LEGO magazines in Brick Tracker. The user's answers of 12 Dec 11:3x (they replace the earlier
// pick): data route 1, BrickBudget's bt-magazines on this PC; BrickBudget owns wanted, bought and copies, and Brick
// Tracker shows them read-only with Open in BrickBudget; new issues on the bell only. Still open with the user: which
// parts of designs A and D make the view, and the phone's list (a synced copy route 1 alone does not give).
//
// - The catalog comes from bt-magazines on desktop-kit's local service (http://127.0.0.1:47380/services/bt-magazines),
//   the one reader of blue-ocean.de on the PC: GET /catalog (with BrickBudget's wanted and bought on each issue), the
//   covers from GET /image/<id>/0, POST /seen for the new-issue mark. This page never reads blue-ocean.de itself.
// - Nothing is kept in Brick Tracker's own data. A device without the service (the phone) shows where to find the
//   magazines: BrickBudget, at VITE_BRICKBUDGET_URL.
// Pure, so the rules are tested (magazines.test.ts).

import { LOCAL_SERVICE_URL } from './localService';
import { formatAmount, formatPrice, type ExchangeRates } from './currency';

export const MAGAZINES_SERVICE = 'bt-magazines';
export const MAGAZINES_URL = `${LOCAL_SERVICE_URL}/services/${MAGAZINES_SERVICE}`;
const TIMEOUT_MS = 4000;

export type MagazineStatus = 'available' | 'upcoming' | 'unavailable';

/** One issue, as much of bt-magazines' issue as this page shows. */
export interface MagazineIssue {
  id: string;
  sectionKey: string;
  series: string;
  title: string;
  issueNumber: number | null;
  issueYear: number | null;
  releaseDate: string | null;
  priceEur: number | null;
  status: MagazineStatus;
  firstSeenAt: string;
  /** On BrickBudget's wishlist (its latest Want tick on any PC). */
  wanted: boolean;
  /** Copies BrickBudget booked as bought (0: not bought). */
  copies: number;
}

/** The catalog as GET /catalog answers it (this page's part). */
export interface MagazineCatalog {
  issues: MagazineIssue[];
  /** When the service last read the shop successfully. */
  lastSuccessAt: string | null;
  /** This PC's new issues not looked at yet (the bell). */
  unseen: string[];
}

/** The six series bt-magazines reads (its MAGAZINE_SECTIONS), in its order. */
export const MAGAZINE_SECTIONS: { key: string; label: string }[] = [
  { key: 'batman', label: 'Batman' },
  { key: 'marvel', label: 'Marvel Avengers' },
  { key: 'starwars', label: 'Star Wars' },
  { key: 'spiderman', label: 'Spider-Man' },
  { key: 'dreamzzz', label: 'DREAMZzz' },
  { key: 'jurassic', label: 'Jurassic World' },
];
export const sectionLabel = (key: string) =>
  MAGAZINE_SECTIONS.find((s) => s.key === key)?.label ?? key;

const STATUSES: MagazineStatus[] = ['available', 'upcoming', 'unavailable'];
const str = (v: unknown) => (typeof v === 'string' ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const MAX_COPIES = 99;

/** One issue from the service's answer, or null when it is not one. */
export function readIssue(raw: unknown): MagazineIssue | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const id = str(r.id);
  const title = str(r.title);
  if (!id || !/^\d{1,20}$/.test(id) || !title) return null;
  const wanted = r.wanted as { on?: unknown } | null | undefined;
  const bought = r.bought as { copies?: unknown } | null | undefined;
  const copies = bought && typeof bought === 'object' ? num(bought.copies) : null;
  return {
    id,
    sectionKey: str(r.sectionKey) ?? '',
    series: str(r.series) ?? '',
    title,
    issueNumber: num(r.issueNumber),
    issueYear: num(r.issueYear),
    releaseDate: str(r.releaseDate),
    priceEur: num(r.priceEur),
    status: STATUSES.includes(r.status as MagazineStatus)
      ? (r.status as MagazineStatus)
      : 'available',
    firstSeenAt: str(r.firstSeenAt) ?? '',
    wanted: !!wanted && typeof wanted === 'object' && wanted.on === true,
    copies: copies === null ? 0 : Math.min(Math.max(Math.round(copies), 0), MAX_COPIES),
  };
}

/** GET /catalog's answer, or null when it is not one. */
export function readCatalog(raw: unknown): MagazineCatalog | null {
  const r = raw as { issues?: unknown; lastSuccessAt?: unknown; unseen?: unknown } | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.issues)) return null;
  return {
    issues: r.issues.map(readIssue).filter((i): i is MagazineIssue => i !== null),
    lastSuccessAt: str(r.lastSuccessAt),
    unseen: Array.isArray(r.unseen)
      ? r.unseen.filter((id): id is string => typeof id === 'string')
      : [],
  };
}

/**
 * The catalog from bt-magazines on this PC, or null when no service answers here (a phone, a PC without it, the
 * browser refusing the local request). Never throws.
 */
export async function fetchMagazineCatalog(
  fetchFn: typeof fetch = fetch
): Promise<MagazineCatalog | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(`${MAGAZINES_URL}/catalog`, {
      signal: ctrl.signal,
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return readCatalog(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The new issues looked at (all of them without ids): off the bell, on this PC. */
export async function markMagazinesSeen(
  ids: string[] | undefined,
  fetchFn: typeof fetch = fetch
): Promise<boolean> {
  try {
    const res = await fetchFn(`${MAGAZINES_URL}/seen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ids ? { ids } : {}),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** An issue's cover, from the service's cache on this PC. */
export const coverUrl = (id: string) => `${MAGAZINES_URL}/image/${encodeURIComponent(id)}/0`;

/**
 * BrickBudget's address, from the non-secret VITE_BRICKBUDGET_URL (never a domain written into the code): https, or
 * http on this PC for a dev server. Null without one, and then no Open in BrickBudget link shows.
 */
export function brickBudgetBase(value: string | undefined | null): string | null {
  const v = (value ?? '').trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    const local =
      u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
    if (u.protocol !== 'https:' && !local) return null;
    if (u.username || u.password || u.search || u.hash) return null;
    return u.origin + u.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export const BRICKBUDGET_URL = brickBudgetBase(
  import.meta.env?.VITE_BRICKBUDGET_URL as string | undefined
);

/** BrickBudget's page of an issue (`?magazine=<id>`), or of all its magazines (`?magazine=all`). */
export const brickBudgetLink = (id: string | 'all', base: string | null = BRICKBUDGET_URL) =>
  base ? `${base}/?magazine=${encodeURIComponent(id)}` : null;

export type MagazineFilter = 'all' | 'new' | 'wanted' | 'bought' | string;

export interface MagazineCard {
  issue: MagazineIssue;
  isNew: boolean;
}

export interface MagazineView {
  cards: MagazineCard[];
  /** How many issues each chip would show. */
  counts: Record<string, number>;
  wanted: number;
  boughtIssues: number;
  boughtCopies: number;
  total: number;
}

/** Newest first: release date, then issue year and number, then when first seen. */
const newestFirst = (a: MagazineIssue, b: MagazineIssue) =>
  (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '') ||
  (b.issueYear ?? 0) - (a.issueYear ?? 0) ||
  (b.issueNumber ?? 0) - (a.issueNumber ?? 0) ||
  b.firstSeenAt.localeCompare(a.firstSeenAt) ||
  a.id.localeCompare(b.id);

/** The view's cards for a chip (all, new, wanted, bought or a series key), and every chip's count. */
export function magazineView(
  issues: MagazineIssue[],
  unseen: string[],
  filter: MagazineFilter
): MagazineView {
  const fresh = new Set(unseen);
  const all = [...issues].sort(newestFirst).map((issue) => ({ issue, isNew: fresh.has(issue.id) }));
  const tests: Record<string, (c: MagazineCard) => boolean> = {
    all: () => true,
    new: (c) => c.isNew,
    // a bought issue is no longer on the wishlist, as BrickBudget shows it
    wanted: (c) => c.issue.wanted && c.issue.copies === 0,
    bought: (c) => c.issue.copies > 0,
  };
  for (const s of MAGAZINE_SECTIONS) tests[s.key] = (c) => c.issue.sectionKey === s.key;
  const counts = Object.fromEntries(
    Object.entries(tests).map(([k, t]) => [k, all.filter(t).length])
  );
  const bought = all.filter(tests.bought);
  return {
    cards: all.filter(tests[filter] ?? tests.all),
    counts,
    wanted: counts.wanted,
    boughtIssues: bought.length,
    boughtCopies: bought.reduce((n, c) => n + c.issue.copies, 0),
    total: all.length,
  };
}

/** An issue's price in the display currency (the shop's is in euros), or null without one. */
export function magazinePrice(
  issue: Pick<MagazineIssue, 'priceEur'>,
  displayCurrency: string,
  rates: ExchangeRates
): string | null {
  if (issue.priceEur === null) return null;
  if (!rates?.HUF) return formatAmount(issue.priceEur, 'EUR');
  if (displayCurrency === 'EUR') return formatAmount(issue.priceEur, 'EUR');
  return formatPrice(issue.priceEur * rates.HUF, displayCurrency, rates);
}

/** "LEGO Batman 47/2026", the issue's short name. */
export const issueName = (
  issue: Pick<MagazineIssue, 'series' | 'title' | 'issueNumber' | 'issueYear'>
) =>
  issue.issueNumber !== null && issue.issueYear !== null
    ? `${issue.series || issue.title} ${issue.issueNumber}/${issue.issueYear}`
    : issue.title;

/** "LEGO Batman 47/2026 and DREAMZzz 9/2026", "A, B and 3 more". */
export function magazineNames(names: string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

/** "read today 04:10", when the list was read. */
export function readLine(at: string | null, now: Date = new Date()): string {
  if (!at) return 'not read yet';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return 'not read yet';
  const time = d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? `read today ${time}`
    : `read ${d.toLocaleDateString('hu-HU', { month: 'short', day: 'numeric' })} ${time}`;
}
