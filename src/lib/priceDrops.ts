import { isPriceQuote, type LegoSet } from '../types';

// The count on the tray icon and on the installed app's icon (CHROME.LT.COUNT): the planned sets whose price dropped
// at the last refresh. The user picked that count (2026-11-23).
//
// A set holds only its latest quotes (marketPrices); the readings before it are in its price-history subcollection,
// which is read one set at a time. So each device keeps, per set, the best price of its last two readings in
// localStorage (the icon is this device's, like the retiring marks in lib/retiring.ts) and the count is derived from
// that: no extra reads and no change to what a backend stores or the rules allow. What it means:
// - A reading is a refresh this device saw: a new `lastPricesRefreshTime` on the set. The best price is the cheapest
//   quote in HUF. A refresh that failed (`error`) or found no price is not a reading and changes nothing.
// - A set dropped when its best price of the last reading is lower than that of the reading before. The same source
//   is compared in its own currency (`price`), so a currency rate moving does not count as a drop; another source
//   taking over as the cheapest is compared in HUF.
// - A device that has seen one reading of a set knows no drop for it until the next refresh. A refresh that happened
//   while this device was closed is compared with the last reading this device saw, which may be older than the
//   refresh before it.
// - Only planned sets count (an ordered set has nothing left to wait for).
// - A refresh writes a set's document only when its prices changed (priceRefreshWrites,
//   LT.FIRESTORE-QUOTA.FIX-6), so a set that did not change gets no new reading, and a drop would stay marked for ever.
//   The mark therefore lasts while its reading is from the newest run: the newest `lastPricesRefreshTime` over all
//   the sets (each run stamps one set, and every changed set carries the run's time) is the last run, and a drop
//   counts only while its reading is less than DROP_WINDOW_MS older than that run. A second run within the window
//   (a refresh of one card, the website's Update all after the 04:00 run) does not clear a mark; the next day's run does.

export const PRICE_DROPS_STORAGE_KEY = 'bt.priceDrops.v1';
/** Records kept at most; the oldest readings go first. */
const MAX_RECORDS = 500;
/**
 * How long before the newest run a reading may be and still show its drop: longer than the hours between a 04:00 run
 * and a manual one the same day, shorter than the day to the next 04:00 run.
 */
export const DROP_WINDOW_MS = 18 * 60 * 60 * 1000;

export interface BestPrice {
  /** The price source (its id) that was the cheapest. */
  source: string;
  /** In that source's own currency. */
  price: number;
  /** In HUF, comparable across sources. */
  priceHuf: number;
}

export interface DropRecord {
  /** `lastPricesRefreshTime` of the reading `best` comes from. */
  refreshedAt: number;
  /** The best price of the latest reading this device saw. */
  best: BestPrice;
  /** The best price of the reading before it; null when this device saw only one. */
  previous: BestPrice | null;
}

/** Keyed by set id. */
export type DropMap = Record<string, DropRecord>;

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const isBestPrice = (v: unknown): v is BestPrice =>
  !!v &&
  typeof v === 'object' &&
  typeof (v as BestPrice).source === 'string' &&
  isNumber((v as BestPrice).price) &&
  isNumber((v as BestPrice).priceHuf);

const isRecord = (v: unknown): v is DropRecord =>
  !!v &&
  typeof v === 'object' &&
  isNumber((v as DropRecord).refreshedAt) &&
  isBestPrice((v as DropRecord).best) &&
  ((v as DropRecord).previous === null || isBestPrice((v as DropRecord).previous));

/** The stored map, dropping anything that is not a well-formed record. */
export function sanitizeDropMap(raw: unknown): DropMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: DropMap = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (isRecord(v)) out[id] = { refreshedAt: v.refreshedAt, best: v.best, previous: v.previous };
  }
  return out;
}

/** The cheapest quote of the set's latest reading, or null when it has none (or the refresh failed). */
export function bestPrice(set: Pick<LegoSet, 'marketPrices'>): BestPrice | null {
  const prices = set.marketPrices;
  if (!prices || prices.error === true) return null;
  let best: BestPrice | null = null;
  for (const [source, quote] of Object.entries(prices)) {
    if (!isPriceQuote(quote) || !(quote.priceHuf > 0)) continue;
    if (!best || quote.priceHuf < best.priceHuf) {
      best = { source, price: quote.price, priceHuf: quote.priceHuf };
    }
  }
  return best;
}

/** Whether `now` is a lower price than `before` (see the note at the top for how the two are compared). */
export function isLower(now: BestPrice, before: BestPrice): boolean {
  if (now.source === before.source && isNumber(now.price) && isNumber(before.price)) {
    return now.price < before.price;
  }
  return now.priceHuf < before.priceHuf;
}

/** Whether the record shows a drop at its latest reading. */
export const hasDropped = (record: DropRecord): boolean =>
  record.previous !== null && isLower(record.best, record.previous);

/**
 * The map brought up to date with the sets. A planned set with a refresh the map has not seen takes its best price as
 * the latest reading and the old one as the reading before. Returns the same object when nothing changed, so a caller
 * can tell by identity.
 */
export function applyReadings(map: DropMap, sets: LegoSet[]): DropMap {
  let next: DropMap | null = null;
  for (const set of sets) {
    if (set.status !== 'planned') continue;
    const refreshedAt = set.lastPricesRefreshTime;
    if (!isNumber(refreshedAt)) continue;
    const best = bestPrice(set);
    if (!best) continue;
    const have = (next ?? map)[set.id];
    if (have && refreshedAt <= have.refreshedAt) continue;
    if (!next) next = { ...map };
    next[set.id] = { refreshedAt, best, previous: have ? have.best : null };
  }
  if (!next) return map;

  const updated: DropMap = next;
  const ids = Object.keys(updated);
  if (ids.length > MAX_RECORDS) {
    ids
      .sort((a, b) => updated[a].refreshedAt - updated[b].refreshedAt)
      .slice(0, ids.length - MAX_RECORDS)
      .forEach((id) => delete updated[id]);
  }
  return updated;
}

/**
 * How many planned sets dropped in price at their latest reading, that reading being from the newest run (see the
 * note at the top: within DROP_WINDOW_MS of the newest `lastPricesRefreshTime` of any set).
 */
export function countPriceDrops(sets: LegoSet[], map: DropMap): number {
  let latestRun = -Infinity;
  for (const set of sets) {
    if (isNumber(set.lastPricesRefreshTime))
      latestRun = Math.max(latestRun, set.lastPricesRefreshTime);
  }
  let count = 0;
  for (const set of sets) {
    if (set.status !== 'planned') continue;
    const record = map[set.id];
    if (!record || !hasDropped(record)) continue;
    if (latestRun - record.refreshedAt < DROP_WINDOW_MS) count += 1;
  }
  return count;
}
