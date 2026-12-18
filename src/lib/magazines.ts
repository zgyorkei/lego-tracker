// LT.MAGAZINES.MAKE: the LEGO magazines in Brick Tracker, as the user's final pick of 17 Dec 2026 says:
// design D (a view of its own from a header Magazines button, one shelf per series, one spine per issue), data
// route 1 on the PC, BrickBudget owning wanted, bought and copies (shown read-only here, with Open in BrickBudget),
// the phone reading BrickBudget's synced copy read-only, and new issues on the bell and as system notifications.
//
// - On a PC the catalog comes from bt-magazines on desktop-kit's local service
//   (http://127.0.0.1:47380/services/bt-magazines), the one reader of blue-ocean.de: GET /catalog (with BrickBudget's
//   wanted and bought on each issue), the covers from GET /image/<id>/0, POST /seen for the bell and POST /notified
//   once a system notification has shown. This page never reads blue-ocean.de itself.
// - Without the service (the phone) the list is BrickBudget's synced Firestore copy (src/lib/brickBudgetCloud.ts):
//   users/{uid}/magazines/{id} holds the same fields as the service's issues, users/{uid}/meta/magazines the
//   new-issue list. Read-only; the covers are not loaded there (colour blocks instead).
// - Nothing is kept in Brick Tracker's own data.
// Pure, so the rules are tested (magazines.test.ts).

import { LOCAL_SERVICE_URL } from './localService';
import { formatAmount, formatPrice, type ExchangeRates } from './currency';

export const MAGAZINES_SERVICE = 'bt-magazines';
export const MAGAZINES_URL = `${LOCAL_SERVICE_URL}/services/${MAGAZINES_SERVICE}`;
const TIMEOUT_MS = 4000;

export type MagazineStatus = 'available' | 'upcoming' | 'unavailable';

/** One issue, as much of bt-magazines' issue (or BrickBudget's synced record of it) as this page shows. */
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
  /** The unseen ones no page on this PC has shown a system notification for yet. */
  toNotify: string[];
}

export interface MagazineSection {
  key: string;
  /** "Star Wars": the shelf is "LEGO Star Wars". */
  label: string;
  /** On a spine: "Star Wars 2026", "Jurassic 2026". */
  short: string;
  /** The spine's top bar and the shelf's swatch. */
  color: string;
  /** The cover block shown where no cover is loaded. */
  cover: string;
  /** The cover block is light, so its text is dark. */
  darkText?: boolean;
}

/** The six series bt-magazines reads (its MAGAZINE_SECTIONS), in its order, with design D's colours. */
export const MAGAZINE_SECTIONS: MagazineSection[] = [
  {
    key: 'batman',
    label: 'Batman',
    short: 'Batman',
    color: '#facc15',
    cover: 'linear-gradient(160deg,#1f2937,#facc15)',
  },
  {
    key: 'marvel',
    label: 'Marvel Avengers',
    short: 'Marvel',
    color: '#7f1d1d',
    cover: 'linear-gradient(160deg,#7f1d1d,#1e3a8a)',
  },
  {
    key: 'starwars',
    label: 'Star Wars',
    short: 'Star Wars',
    color: '#e3000b',
    cover: 'linear-gradient(160deg,#e3000b,#1f2937)',
  },
  {
    key: 'spiderman',
    label: 'Spider-Man',
    short: 'Spider-Man',
    color: '#006cb7',
    cover: 'linear-gradient(160deg,#006cb7,#e3000b)',
  },
  {
    key: 'dreamzzz',
    label: 'DREAMZzz',
    short: 'DREAMZzz',
    color: '#6d28d9',
    cover: 'linear-gradient(160deg,#6d28d9,#f9a8d4)',
  },
  {
    key: 'jurassic',
    label: 'Jurassic World',
    short: 'Jurassic',
    color: '#16a34a',
    cover: 'linear-gradient(160deg,#16a34a,#a3e635)',
    darkText: true,
  },
];

/** Where an issue of a series this page does not know goes (bt-magazines sends none today). */
const OTHER_SECTION: MagazineSection = {
  key: '',
  label: 'Other magazines',
  short: 'LEGO',
  color: '#6b7280',
  cover: 'linear-gradient(160deg,#374151,#9ca3af)',
};

export const sectionOf = (key: string): MagazineSection =>
  MAGAZINE_SECTIONS.find((s) => s.key === key) ?? OTHER_SECTION;
export const sectionLabel = (key: string) => sectionOf(key).label;

const STATUSES: MagazineStatus[] = ['available', 'upcoming', 'unavailable'];
const ISSUE_ID = /^\d{1,20}$/;
const str = (v: unknown) => (typeof v === 'string' ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const MAX_COPIES = 99;
const ids = (v: unknown) =>
  Array.isArray(v)
    ? v.filter((id): id is string => typeof id === 'string' && ISSUE_ID.test(id))
    : [];

/** One issue from the service's answer or a synced record, or null when it is not one. */
export function readIssue(raw: unknown): MagazineIssue | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const id = str(r.id);
  const title = str(r.title);
  if (!id || !ISSUE_ID.test(id) || !title) return null;
  const wanted = r.wanted as { on?: unknown } | null | undefined;
  const bought = r.bought as { copies?: unknown } | null | undefined;
  // A purchase is at least one copy: BrickBudget's own reader (recordOf) counts one without a usable count as one.
  const copies = bought && typeof bought === 'object' ? (num(bought.copies) ?? 1) : null;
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
    copies: copies === null ? 0 : Math.min(Math.max(Math.round(copies), 1), MAX_COPIES),
  };
}

/** GET /catalog's answer, or null when it is not one. */
export function readCatalog(raw: unknown): MagazineCatalog | null {
  const r = raw as {
    issues?: unknown;
    lastSuccessAt?: unknown;
    unseen?: unknown;
    toNotify?: unknown;
  } | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.issues)) return null;
  return {
    issues: r.issues.map(readIssue).filter((i): i is MagazineIssue => i !== null),
    lastSuccessAt: str(r.lastSuccessAt),
    unseen: ids(r.unseen),
    toNotify: ids(r.toNotify),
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

async function post(path: string, body: unknown, fetchFn: typeof fetch): Promise<boolean> {
  try {
    const res = await fetchFn(`${MAGAZINES_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** The new issues looked at (all of them without ids): off the bell, on this PC. */
export const markMagazinesSeen = (ids: string[] | undefined, fetchFn: typeof fetch = fetch) =>
  post('/seen', ids ? { ids } : {}, fetchFn);

/** A system notification has shown these issues: no page on this PC shows one for them again. */
export const markMagazinesNotified = (ids: string[], fetchFn: typeof fetch = fetch) =>
  post('/notified', { ids }, fetchFn);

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
  import.meta.env.VITE_BRICKBUDGET_URL as string | undefined
);

/** BrickBudget's page of an issue (`?magazine=<id>`), or of all its magazines (`?magazine=all`). */
export const brickBudgetLink = (id: string | 'all', base: string | null = BRICKBUDGET_URL) =>
  base ? `${base}/?magazine=${encodeURIComponent(id)}` : null;

/** Newest first: release date, then issue year and number, then when first seen. */
const newestFirst = (a: MagazineIssue, b: MagazineIssue) =>
  (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '') ||
  (b.issueYear ?? 0) - (a.issueYear ?? 0) ||
  (b.issueNumber ?? 0) - (a.issueNumber ?? 0) ||
  b.firstSeenAt.localeCompare(a.firstSeenAt) ||
  a.id.localeCompare(b.id);

/** One series' shelf: its issues newest first (left), and what its header counts. */
export interface Shelf {
  section: MagazineSection;
  /** "LEGO Star Wars". */
  title: string;
  issues: MagazineIssue[];
  /** Issues bought, and the copies of them. */
  bought: number;
  copies: number;
  /** Wanted and not bought yet (a bought issue is off the wishlist, as BrickBudget shows it). */
  wanted: number;
  /** New issues not looked at yet. */
  fresh: number;
}

/** The shelves, one per series that has issues, in bt-magazines' order (an unknown series last). */
export function magazineShelves(issues: MagazineIssue[], unseen: string[]): Shelf[] {
  const fresh = new Set(unseen);
  const known = new Set(MAGAZINE_SECTIONS.map((s) => s.key));
  const groups = [...MAGAZINE_SECTIONS, OTHER_SECTION].map((section) => ({
    section,
    issues: issues
      .filter((i) =>
        section === OTHER_SECTION ? !known.has(i.sectionKey) : i.sectionKey === section.key
      )
      .sort(newestFirst),
  }));
  return groups
    .filter((g) => g.issues.length > 0)
    .map(({ section, issues: list }) => {
      const bought = list.filter((i) => i.copies > 0);
      return {
        section,
        title: section === OTHER_SECTION ? section.label : `LEGO ${section.label}`,
        issues: list,
        bought: bought.length,
        copies: bought.reduce((n, i) => n + i.copies, 0),
        wanted: list.filter((i) => i.wanted && i.copies === 0).length,
        fresh: list.filter((i) => fresh.has(i.id)).length,
      };
    });
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * A shelf header's counts: ["19 issues", "1 bought (2 copies)", "1 wanted", "1 new"], or ["19 issues", "0 bought"]
 * when none of those apply. The phone shows only the first.
 */
export function shelfCountParts(shelf: Shelf): string[] {
  const parts = [plural(shelf.issues.length, 'issue')];
  if (shelf.bought > 0)
    parts.push(
      shelf.copies > shelf.bought
        ? `${shelf.bought} bought (${plural(shelf.copies, 'copy', 'copies')})`
        : `${shelf.bought} bought`
    );
  if (shelf.wanted > 0) parts.push(`${shelf.wanted} wanted`);
  if (shelf.fresh > 0) parts.push(`${shelf.fresh} new`);
  if (parts.length === 1) parts.push('0 bought');
  return parts;
}

export const shelfCountLine = (shelf: Shelf) => shelfCountParts(shelf).join(', ');

/** A spine's colour: bought (green, check), wanted (yellow, star) or neither. */
export type SpineState = 'got' | 'want' | 'none';
export const spineState = (issue: Pick<MagazineIssue, 'copies' | 'wanted'>): SpineState =>
  issue.copies > 0 ? 'got' : issue.wanted ? 'want' : 'none';

/**
 * The spine's upright text: the series' short name ("Star Wars") and the year (2026, or null). The view shows the
 * year only from sm up: a phone's spine is too short for "Spider-Man 2026".
 */
export const spineLabel = (issue: Pick<MagazineIssue, 'sectionKey' | 'issueYear'>) => ({
  name: sectionOf(issue.sectionKey).short,
  year: issue.issueYear,
});

/** "33/2026", or null without a number. */
export const issueNumberText = (issue: Pick<MagazineIssue, 'issueNumber' | 'issueYear'>) =>
  issue.issueNumber !== null && issue.issueYear !== null
    ? `${issue.issueNumber}/${issue.issueYear}`
    : null;

/** The detail panel's number line: "33/2026 - Star Wars". */
export const issueNumberLine = (
  issue: Pick<MagazineIssue, 'issueNumber' | 'issueYear' | 'sectionKey'>
) => {
  const label = sectionLabel(issue.sectionKey);
  const number = issueNumberText(issue);
  return number ? `${number} - ${label}` : label;
};

export const availabilityLabel = (status: MagazineStatus) =>
  status === 'upcoming' ? 'Coming soon' : status === 'unavailable' ? 'Sold out' : 'In stock';

/** Where BrickBudget keeps the issue: as bought (with its copies), on its wishlist, or neither. */
export function keptInLine(issue: Pick<MagazineIssue, 'copies' | 'wanted'>): string {
  if (issue.copies > 1) return `BrickBudget, as bought (${issue.copies} copies)`;
  if (issue.copies === 1) return 'BrickBudget, as bought';
  if (issue.wanted) return "BrickBudget's wishlist";
  return "Not on BrickBudget's lists";
}

/** "Dec 9, 2026", or null for a date that is not one. */
export function firstSeenLine(at: string): string | null {
  if (!at) return null;
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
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

/** The detail panel's price: the display currency with the shop's euros beside it ("2 370 HUF (5,99 €)"). */
export function priceLine(
  issue: Pick<MagazineIssue, 'priceEur'>,
  displayCurrency: string,
  rates: ExchangeRates
): string | null {
  const shown = magazinePrice(issue, displayCurrency, rates);
  if (shown === null || issue.priceEur === null) return shown;
  const euro = formatAmount(issue.priceEur, 'EUR');
  return shown === euro ? shown : `${shown} (${euro})`;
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

/** A system notification's words for new issues. */
export function magazineNotice(names: string[]): { title: string; body: string } {
  return {
    title: names.length === 1 ? 'A new LEGO magazine' : `${names.length} new LEGO magazines`,
    body: magazineNames(names),
  };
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

// --- BrickBudget's synced copy (the phone) ---

/** How long BrickBudget marks its new-issue list's issues new (its NEW_FOR_MS). */
export const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_IDS = 500;

/** The issues of BrickBudget's users/{uid}/magazines documents (the document id is the issue id). */
export function readCloudIssues(docs: { id: string; data: unknown }[]): MagazineIssue[] {
  return docs
    .map((d) => {
      const data = d.data && typeof d.data === 'object' ? d.data : {};
      return readIssue({ ...(data as Record<string, unknown>), id: d.id });
    })
    .filter((i): i is MagazineIssue => i !== null);
}

/**
 * The new issues in BrickBudget's users/{uid}/meta/magazines document (`{ ids, at }`, as its magazineCloud writes
 * it): the list while under a week old, else none.
 */
export function cloudNewIds(raw: unknown, now: Date = new Date()): string[] {
  const news = raw as { ids?: unknown; at?: unknown } | null;
  if (!news || typeof news !== 'object' || typeof news.at !== 'string') return [];
  const at = Date.parse(news.at);
  if (!Number.isFinite(at) || now.getTime() - at > NEW_FOR_MS) return [];
  return ids(news.ids).slice(0, MAX_IDS);
}

/** A list of issue ids kept on this device (seen, notified), or empty. */
export function loadIds(storage: Pick<Storage, 'getItem'> | null, key: string): string[] {
  try {
    const raw = storage?.getItem(key);
    return raw ? ids(JSON.parse(raw)).slice(-MAX_IDS) : [];
  } catch {
    return [];
  }
}

/** Keeps a list of issue ids on this device, the newest MAX_IDS. */
export function saveIds(
  storage: Pick<Storage, 'setItem'> | null,
  key: string,
  list: string[]
): void {
  try {
    storage?.setItem(key, JSON.stringify([...new Set(list)].slice(-MAX_IDS)));
  } catch {
    // Storage can be unavailable (private mode); the marks then last this page only.
  }
}
