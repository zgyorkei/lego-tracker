import type { LegoSet } from '../types';
import { baseSetNumber } from './retiring';
import { themeFill, wantsTheme } from './theme';

// LT.THEME-AUTO: the one-time fill of the sets that were added before the theme was read by
// itself (or whose lookup failed and was marked done: SetCard sets hasFetchedLegoInfo even then).
// Pure rules and one batch runner, with the page's pieces handed in, so the specs run it with
// fakes and no timers. The hook that owns the timing is src/hooks/useThemeBackfill.ts.
//
// Kept few and polite on purpose: one theme-only read per set (GET /api/lego/:n?themeOnly=true:
// one LEGO.com page in the local browser, Brickset only for what that names none, never Gemini),
// 5 s apart (the website's route allows 12 a minute and Brickset 429s a quick run), 8 sets a
// batch, a pause between batches, and no read for a set that was tried lately. A set costs one
// write of `{ theme }` alone, only when a theme was found, so a pass over the whole account is
// at most one write per set and no read of Firestore's.

/**
 * localStorage key of the per-device record of what was tried (set id to the last try).
 * v2 (LT.THEME.PHONE-MISSING): a build from before LT.THEME-AUTO.FIX2 (29 Dec 2026) wrote a
 * week-long "none" for a read Brickset had throttled, which kept those sets unread until
 * about 5 Jan; the new key starts the record afresh.
 */
export const THEME_TRIED_KEY = 'bt.theme.tried.v2';
/** The record's earlier key, removed when the hook starts. */
export const THEME_TRIED_OLD_KEYS = ['bt.theme.tried.v1'] as const;

/** Sets read in one batch. */
export const BACKFILL_BATCH = 8;
/** Between two lookups of a batch. */
export const BACKFILL_GAP_MS = 5_000;
/** Between one batch and the next. */
export const BACKFILL_BATCH_PAUSE_MS = 60_000;
/** A set no source named a theme for is asked again after a week (a new listing, a fixed page). */
export const RETRY_NONE_MS = 7 * 24 * 60 * 60 * 1000;
/** A set whose read failed (offline, throttled, a server error) is asked again after an hour. */
export const RETRY_ERROR_MS = 60 * 60 * 1000;
/** How long a write is waited for before the batch stops (Firestore holds it while offline or out of quota). */
export const SAVE_WAIT_MS = 10_000;

export type TriedOutcome = 'none' | 'error';
export type TriedMap = Record<string, { at: number; outcome: TriedOutcome }>;

/** What the stored map holds, with anything that is not a valid entry dropped. */
export function sanitizeTried(raw: unknown): TriedMap {
  const out: TriedMap = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const v = value as { at?: unknown; outcome?: unknown } | null;
    if (
      v &&
      typeof v.at === 'number' &&
      Number.isFinite(v.at) &&
      (v.outcome === 'none' || v.outcome === 'error')
    ) {
      out[id] = { at: v.at, outcome: v.outcome };
    }
  }
  return out;
}

/** Whether a set that was tried is to be asked again. */
export function retryDue(entry: TriedMap[string] | undefined, now: number): boolean {
  if (!entry) return true;
  const wait = entry.outcome === 'none' ? RETRY_NONE_MS : RETRY_ERROR_MS;
  // A time in the future (a clock set back) counts as due rather than blocking for ever.
  return entry.at > now || now - entry.at >= wait;
}

/**
 * The sets to read a theme for now: planned and purchased ones with no theme (the user's own
 * choice is a theme, so a hand-picked one is never in this list), whose details were read
 * already (the card's own effect reads those that were not, and takes the theme with them), and
 * that were not tried lately. At most `limit`, in the list's order.
 */
export function pickThemeBackfill(
  sets: readonly LegoSet[],
  tried: TriedMap,
  now: number,
  limit = BACKFILL_BATCH
): LegoSet[] {
  const out: LegoSet[] = [];
  for (const set of sets) {
    if (out.length >= limit) break;
    if (set.status !== 'planned' && set.status !== 'ordered') continue;
    if (!wantsTheme(set)) continue;
    if (set.hasFetchedLegoInfo === false) continue;
    if (!baseSetNumber(set.setNumber)) continue;
    if (!retryDue(tried[set.id], now)) continue;
    out.push(set);
  }
  return out;
}

/** How many sets still wait for a theme and are due (for "go on with the next batch?"). */
export function countThemeBackfill(sets: readonly LegoSet[], tried: TriedMap, now: number): number {
  return pickThemeBackfill(sets, tried, now, Number.MAX_SAFE_INTEGER).length;
}

/**
 * The record without its failed reads: what "Read themes now" starts from, so a set whose read
 * failed lately (the hour's wait) is asked again at the user's request. "None found" stays: a
 * source that named no theme a minute ago is not asked again by a click.
 */
export function withoutErrors(tried: TriedMap): TriedMap {
  const out: TriedMap = {};
  for (const [id, entry] of Object.entries(tried)) if (entry.outcome !== 'error') out[id] = entry;
  return out;
}

/** The record without entries of sets that are gone, or that have a theme now. */
export function pruneTried(tried: TriedMap, sets: readonly LegoSet[]): TriedMap {
  const waiting = new Set(sets.filter(wantsTheme).map((s) => s.id));
  const out: TriedMap = {};
  for (const [id, entry] of Object.entries(tried)) if (waiting.has(id)) out[id] = entry;
  return out;
}

/**
 * Why a pass stopped, for the line the page shows (LT.THEME.PHONE-MISSING: a stop used to be a
 * console warning, so on a phone nobody could tell "not tried yet" from "stopped"):
 * `throttled` a 429 (the route's limit or Brickset's), `offline` the request did not get
 * through, `server` any other failed read, `refused` Firebase refused the write (the rules in
 * the Firebase project are older than the app), `save-failed` another failed write,
 * `unconfirmed` the write was not confirmed in time (offline or the quota out: kept on the
 * device and sent later).
 */
export type BackfillProblem =
  | 'throttled'
  | 'offline'
  | 'server'
  | 'refused'
  | 'save-failed'
  | 'unconfirmed';

/** What one theme-only read came to. */
export type ThemeRead =
  | { kind: 'found'; theme: string }
  | { kind: 'none' }
  | { kind: 'error'; reason: 'throttled' | 'offline' | 'server' };

/**
 * One theme-only read through the lookup routes (the local service when it runs, else the
 * website's). 404 is "no source names one"; a throttle, another status and a network failure are
 * errors, which stop the batch.
 */
export async function readTheme(
  setNumber: string,
  fetchImpl: (path: string) => Promise<Response>
): Promise<ThemeRead> {
  try {
    const res = await fetchImpl(
      `/api/lego/${encodeURIComponent(baseSetNumber(setNumber))}?themeOnly=true`
    );
    if (res.status === 404) return { kind: 'none' };
    if (res.status === 429) return { kind: 'error', reason: 'throttled' };
    if (!res.ok) return { kind: 'error', reason: 'server' };
    const body = (await res.json()) as { theme?: unknown } | null;
    // The route's own grouping is applied again by themeFill, so what is returned here is only
    // checked for being text.
    return typeof body?.theme === 'string' && body.theme.trim()
      ? { kind: 'found', theme: body.theme }
      : { kind: 'none' };
  } catch {
    return { kind: 'error', reason: 'offline' };
  }
}

/** Firestore's own code on an error, when it carries one. */
const errorCode = (err: unknown): string | undefined =>
  typeof (err as { code?: unknown } | null)?.code === 'string'
    ? (err as { code: string }).code
    : undefined;

/** The problem a failed write is: a refusal by the rules, or any other failure. */
export const saveProblem = (err: unknown): BackfillProblem =>
  errorCode(err) === 'permission-denied' ? 'refused' : 'save-failed';

export interface BackfillDeps {
  /** The sets as loaded when the batch starts. */
  sets: readonly LegoSet[];
  /** A set as it is now, or undefined once deleted: the batch re-checks it before writing. */
  getSet: (id: string) => LegoSet | undefined;
  tried: TriedMap;
  now: () => number;
  read: (setNumber: string) => Promise<ThemeRead>;
  /** The write of `{ theme }` (useSets' updateSet); it may stay open while Firestore is offline. */
  save: (id: string, update: Pick<LegoSet, 'theme'>) => Promise<void>;
  /** Pause between two reads. */
  wait: (ms: number) => Promise<void>;
  /** Resolves after `ms`: how long a write is waited for (a separate timer so a spec can hold it open). */
  waitForSave: (ms: number) => Promise<void>;
  /** True once the page went away, was hidden or signed out: the batch stops at the next set. */
  cancelled: () => boolean;
  /** Called after each set, with the record so far, so it can be stored. */
  onTried?: (tried: TriedMap) => void;
}

export interface BackfillResult {
  tried: TriedMap;
  filled: number;
  /** 'done': every picked set was read; 'halted': a failure (read, write) says do not go on now; 'cancelled'. */
  stopped: 'done' | 'halted' | 'cancelled';
  /** Why it halted (set exactly when `stopped` is 'halted'). */
  problem?: BackfillProblem;
}

/**
 * One batch: the picked sets one at a time, `BACKFILL_GAP_MS` apart. A theme found is written
 * only if the set still has none when the answer arrives (themeFill on the set as it is now), so
 * a theme the user picked meanwhile, or another device filled, is never overwritten. A set no
 * source names a theme for is remembered for a week, a failed read for an hour and the batch stops
 * at it (the next ones would meet the same wall); a write the server does not confirm within
 * `SAVE_WAIT_MS` (offline, the free quota out) stops it too, the change already shown from the
 * device's copy and sent when Firestore answers, and is not asked again.
 */
export async function runBackfillBatch(deps: BackfillDeps): Promise<BackfillResult> {
  let tried = { ...deps.tried };
  let filled = 0;
  const batch = pickThemeBackfill(deps.sets, tried, deps.now());
  const note = (id: string, outcome: TriedOutcome) => {
    tried = { ...tried, [id]: { at: deps.now(), outcome } };
    deps.onTried?.(tried);
  };

  for (let i = 0; i < batch.length; i++) {
    if (deps.cancelled()) return { tried, filled, stopped: 'cancelled' };
    if (i > 0) {
      await deps.wait(BACKFILL_GAP_MS);
      if (deps.cancelled()) return { tried, filled, stopped: 'cancelled' };
    }
    const set = batch[i];
    const read = await deps.read(set.setNumber);
    if (read.kind === 'error') {
      note(set.id, 'error');
      return { tried, filled, stopped: 'halted', problem: read.reason };
    }
    if (read.kind === 'none') {
      note(set.id, 'none');
      continue;
    }
    // The set as it is now: it may have been deleted, or given a theme, while the read ran.
    const current = deps.getSet(set.id);
    const update = current ? themeFill(current, read.theme) : null;
    if (!update) {
      if (!current) continue;
      // Filled meanwhile (or the answer groups to nothing): nothing to write; a theme that groups to
      // nothing is "none found".
      if (wantsTheme(current)) note(set.id, 'none');
      continue;
    }
    const saved = await Promise.race([
      deps.save(set.id, update).then(
        () => ({ kind: 'saved' }) as const,
        (error: unknown) => ({ kind: 'failed', error }) as const
      ),
      deps.waitForSave(SAVE_WAIT_MS).then(() => ({ kind: 'pending' }) as const),
    ]);
    if (saved.kind === 'failed') {
      note(set.id, 'error');
      return { tried, filled, stopped: 'halted', problem: saveProblem(saved.error) };
    }
    filled++;
    if (saved.kind === 'pending') {
      return { tried, filled, stopped: 'halted', problem: 'unconfirmed' };
    }
  }
  return { tried, filled, stopped: 'done' };
}

/**
 * Where the backfill is, for the line under the toolbar: `idle` nothing running (or not yet
 * started), `waiting` a batch is due soon, `reading` a batch is under way, `stopped` it halted
 * with `problem` (until the next visit or "Read themes now"). `due` is the sets that wait for a
 * theme and may be asked now; `total` is what `due` was when this run began, so
 * `total - due` is how many it has dealt with.
 */
export interface BackfillStatus {
  phase: 'idle' | 'waiting' | 'reading' | 'stopped';
  due: number;
  total: number;
  problem: BackfillProblem | null;
}

export const IDLE_BACKFILL: BackfillStatus = { phase: 'idle', due: 0, total: 0, problem: null };

/** The sentence for a stop. A refusal by the rules says what to sync, as the deal percentage's does. */
export function backfillProblemText(problem: BackfillProblem): string {
  switch (problem) {
    case 'throttled':
      return 'The theme sources are busy (too many reads in a short time). Themes are read again a little later.';
    case 'offline':
      return 'Could not reach the server to read themes. They are read again when you open the app, or press Read themes now.';
    case 'server':
      return 'The server could not read a theme just now. They are read again later, or press Read themes now.';
    case 'refused':
      return 'Firebase refused to save a theme. The Firestore rules in your Firebase project are probably older than this app: sync firestore.rules (it must allow theme), then press Read themes now.';
    case 'save-failed':
      return 'A theme could not be saved. Press Read themes now to try again.';
    case 'unconfirmed':
      return 'Themes are kept on this device and sent when Firebase answers (offline, or its free limit is used up).';
  }
}

export interface BackfillLine {
  text: string;
  /** 'problem' is drawn as a warning, 'info' as a plain note. */
  tone: 'info' | 'problem';
  /** Whether "Read themes now" is offered: not while a batch is under way. */
  canStart: boolean;
}

/**
 * The line to show, or null when there is nothing to say (no set waits for a theme and nothing
 * went wrong). While it reads: "Reading themes: 3 of 41".
 */
export function backfillLine(status: BackfillStatus): BackfillLine | null {
  if (status.problem) {
    return {
      text: backfillProblemText(status.problem),
      // An unconfirmed write is not a failure: it is kept and sent later.
      tone: status.problem === 'unconfirmed' ? 'info' : 'problem',
      canStart: true,
    };
  }
  if (status.due <= 0) return null;
  if (status.phase === 'reading' || status.phase === 'waiting') {
    const total = Math.max(status.total, status.due);
    const done = Math.min(total, Math.max(0, total - status.due));
    return {
      text: `Reading themes: ${done} of ${total}`,
      tone: 'info',
      canStart: status.phase === 'waiting',
    };
  }
  const n = status.due;
  return {
    text: `${n} ${n === 1 ? 'set has' : 'sets have'} no theme yet.`,
    tone: 'info',
    canStart: true,
  };
}
