import type { LegoSet, Minifigure } from '../types';
import { baseSetNumber } from './retiring';

// Which sets have a figure checklist on their card, and asking for the figures
// (GET /api/minifigures/:setNumber).
//
// A collectible series is told by its number first: LEGO numbers them 8683 to
// 8833 (Series 1 to 8) and from 71000 on, and names a new one only "Series 30"
// or "F1 Collectible Race Cars Series 2", so a name check alone misses it. The
// few sets in 71000-71099 that are not a series are big licensed sets.
//
// A series announced before Brickset lists its figures has none when it is
// added, so a series card without figures asks again when it shows: at most
// once a day per device (an hour after a failed request), one set at a time,
// and without Gemini. The time is kept on this device in localStorage, not on
// the set: a new set field would need a rules deployment (see retiring.ts).

const OLD_SERIES = new Set(['8683', '8684', '8803', '8804', '8805', '8827', '8831', '8833']);
const NOT_SERIES = new Set(['71006', '71016', '71040', '71042', '71043', '71044']);
const SERIES_NAME = /mini\s?-?fig|collect[ai]bles?|\bseries\b/i;

type SetRef = Pick<LegoSet, 'setNumber' | 'name'>;

export function isMinifigureSeries(set: SetRef, lookedUpName?: string | null): boolean {
  const n = baseSetNumber(set.setNumber);
  if (OLD_SERIES.has(n) || (/^710\d\d$/.test(n) && !NOT_SERIES.has(n))) return true;
  return SERIES_NAME.test(set.name || '') || SERIES_NAME.test(lookedUpName || '');
}

/** What a details refresh asks figures for: a series, and longer numbers (figure packs) as before. */
export const wantsFigures = (set: SetRef, lookedUpName?: string | null): boolean =>
  isMinifigureSeries(set, lookedUpName) || set.setNumber.length > 5;

/**
 * The set's figures, or null when the request failed. `auto` marks the app's
 * own check, which the server answers without Gemini.
 */
export async function fetchSetFigures(
  setNumber: string,
  opts: { auto?: boolean; fetchImpl?: (url: string) => Promise<Response> } = {}
): Promise<Minifigure[] | null> {
  const url = `/api/minifigures/${encodeURIComponent(baseSetNumber(setNumber))}`;
  const res = await (opts.fetchImpl ?? fetch)(opts.auto ? `${url}?auto=1` : url);
  if (!res.ok) return null;
  const data: unknown = await res.json();
  return isRecord(data) ? toFigures(data.figures) : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The well-formed entries of an answer's figures: an id and a name, the image when it is a string. */
function toFigures(list: unknown): Minifigure[] {
  if (!Array.isArray(list)) return [];
  const figures: Minifigure[] = [];
  for (const entry of list as unknown[]) {
    if (isRecord(entry) && typeof entry.id === 'string' && typeof entry.name === 'string') {
      figures.push({
        id: entry.id,
        name: entry.name,
        image: typeof entry.image === 'string' ? entry.image : null,
      });
    }
  }
  return figures;
}

export const FIGURE_CHECKS_KEY = 'bt.minifigs.checked.v1';
export const FIGURE_CHECK_MS = 24 * 60 * 60 * 1000;
export const FIGURE_RETRY_MS = 60 * 60 * 1000;
/** Records older than this are dropped when the map is written. */
const FORGET_MS = 30 * 24 * 60 * 60 * 1000;

/** Base set number to the time (epoch ms) it may be asked again. */
export type FigureChecks = Record<string, number>;

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

function readChecks(storage: KeyValueStore | undefined): FigureChecks {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(FIGURE_CHECKS_KEY) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).filter((e): e is [string, number] => typeof e[1] === 'number')
    );
  } catch {
    return {};
  }
}

function writeChecks(storage: KeyValueStore | undefined, checks: FigureChecks, now: number): void {
  const kept = Object.entries(checks).filter(([, next]) => next > now - FORGET_MS);
  try {
    storage?.setItem(FIGURE_CHECKS_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    /* storage full or blocked: the check is simply asked again */
  }
}

/** Whether a card should ask for its series' figures now. */
export function figureCheckDue(
  set: SetRef & Pick<LegoSet, 'minifigures'>,
  checks: FigureChecks,
  now: number
): boolean {
  if (set.minifigures?.length || !isMinifigureSeries(set)) return false;
  const next = checks[baseSetNumber(set.setNumber)];
  return !(typeof next === 'number' && next > now);
}

function browserStorage(): KeyValueStore | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * The automatic check of a series card without figures. Resolves with the
 * figures found, or null when it was not due or found none.
 */
export function checkSeriesFigures(
  set: SetRef & Pick<LegoSet, 'minifigures'>,
  deps: {
    storage?: KeyValueStore;
    now?: () => number;
    fetchImpl?: (url: string) => Promise<Response>;
  } = {}
): Promise<Minifigure[] | null> {
  const run = async (): Promise<Minifigure[] | null> => {
    const storage = deps.storage ?? browserStorage();
    const now = (deps.now ?? Date.now)();
    const key = baseSetNumber(set.setNumber);
    const checks = readChecks(storage);
    if (!figureCheckDue(set, checks, now)) return null;
    writeChecks(storage, { ...checks, [key]: now + FIGURE_RETRY_MS }, now);
    const figures = await fetchSetFigures(set.setNumber, {
      auto: true,
      fetchImpl: deps.fetchImpl,
    }).catch(() => null);
    const wait = figures === null ? FIGURE_RETRY_MS : FIGURE_CHECK_MS;
    writeChecks(storage, { ...readChecks(storage), [key]: now + wait }, now);
    return figures?.length ? figures : null;
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}
