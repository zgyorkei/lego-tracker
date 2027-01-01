// LT.DEALS: when each planned set became a deal, and the bell's entries for it
// (the user's answer 10: "in the bell once per set; a new crossing after it
// dropped out counts again"; planned sets only, purchased sets never alert).
// Kept on this device, per account, like the retiring marks (src/lib/retiring.ts):
// nothing here is written to a backend. Pure, so the specs drive it.

/** Per account: the key holds the account's uid. */
export const dealWatchKey = (uid: string): string => `bt.deals.watch.v1.${uid}`;
export const dealInboxKey = (uid: string): string => `bt.deals.inbox.v1.${uid}`;
/** Bell entries kept at most; the oldest read ones go first. */
const MAX_NOTICES = 30;

/** What the watch last saw of one planned set. */
export interface DealSeen {
  deal: boolean;
  /** The percentage that applied then. */
  threshold: number;
  /** When it became a deal (ISO), while it is one. */
  since?: string;
}

export interface DealWatchState {
  /** False until the first look on this device, which announces nothing. */
  seeded: boolean;
  sets: Record<string, DealSeen>;
}

export const EMPTY_WATCH: DealWatchState = { seeded: false, sets: {} };

/** One planned set as the watch sees it now. */
export interface DealLook {
  id: string;
  deal: boolean;
  threshold: number;
}

const isSeen = (v: unknown): v is DealSeen =>
  !!v &&
  typeof v === 'object' &&
  typeof (v as DealSeen).deal === 'boolean' &&
  typeof (v as DealSeen).threshold === 'number' &&
  ((v as DealSeen).since === undefined || typeof (v as DealSeen).since === 'string');

/** The stored state, dropping anything malformed. */
export function sanitizeWatch(raw: unknown): DealWatchState {
  if (!raw || typeof raw !== 'object') return EMPTY_WATCH;
  const r = raw as { seeded?: unknown; sets?: unknown };
  const sets: Record<string, DealSeen> = {};
  if (r.sets && typeof r.sets === 'object') {
    for (const [id, v] of Object.entries(r.sets as Record<string, unknown>)) {
      if (isSeen(v)) sets[id] = { ...v };
    }
  }
  return { seeded: r.seeded === true, sets };
}

/**
 * One look at the planned sets. A set that is a deal now and was not at the
 * last look gets `since = at`, and is announced when the look is not the
 * device's first and the percentage that applies to it is the one that applied
 * then: a price that moved, not the user turning the stepper, which he sees
 * happen in front of him. A set that stops being a deal loses `since`, so its
 * next crossing counts again. Sets that are not planned any more are dropped.
 * The same state object comes back when nothing changed (no storage write).
 */
export function stepDealWatch(
  state: DealWatchState,
  looks: readonly DealLook[],
  at: string
): { state: DealWatchState; crossed: string[] } {
  const crossed: string[] = [];
  const sets: Record<string, DealSeen> = {};
  let changed = !state.seeded;
  for (const look of looks) {
    const prev = state.sets[look.id];
    let next: DealSeen;
    if (look.deal && !prev?.deal) {
      next = { deal: true, threshold: look.threshold, since: at };
      if (state.seeded && (!prev || prev.threshold === look.threshold)) crossed.push(look.id);
    } else if (look.deal) {
      next = { deal: true, threshold: look.threshold, since: prev.since ?? at };
    } else {
      next = { deal: false, threshold: look.threshold };
    }
    if (
      !prev ||
      prev.deal !== next.deal ||
      prev.threshold !== next.threshold ||
      prev.since !== next.since
    )
      changed = true;
    sets[look.id] = next;
  }
  if (Object.keys(state.sets).some((id) => !(id in sets))) changed = true;
  return changed ? { state: { seeded: true, sets }, crossed } : { state, crossed };
}

/** When each current deal began on this device (it no longer orders the Deals list: LT.DEALS.PRICE-ORDER). */
export function dealSince(state: DealWatchState): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, seen] of Object.entries(state.sets))
    if (seen.deal && seen.since) out[id] = seen.since;
  return out;
}

/** A bell entry: a planned set that became a deal. */
export interface DealNotice {
  setId: string;
  setNumber: string;
  name: string;
  /** Percent below lego.com when it crossed. */
  discount: number;
  /** When it crossed (ISO). */
  at: string;
  read: boolean;
}

const isNotice = (v: unknown): v is DealNotice =>
  !!v &&
  typeof v === 'object' &&
  typeof (v as DealNotice).setId === 'string' &&
  typeof (v as DealNotice).setNumber === 'string' &&
  typeof (v as DealNotice).name === 'string' &&
  typeof (v as DealNotice).discount === 'number' &&
  typeof (v as DealNotice).at === 'string' &&
  typeof (v as DealNotice).read === 'boolean';

/** The stored bell list, dropping anything malformed and any repeat of a set. */
export function sanitizeDealInbox(raw: unknown): DealNotice[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DealNotice[] = [];
  for (const v of raw) {
    if (!isNotice(v) || seen.has(v.setId)) continue;
    seen.add(v.setId);
    out.push({ ...v });
  }
  return out.slice(0, MAX_NOTICES);
}

/**
 * The bell list with each crossing first and unread. A new crossing of a set
 * the list already holds replaces that entry (it counts again).
 */
export function addDealNotices(
  inbox: readonly DealNotice[],
  fresh: readonly Omit<DealNotice, 'read'>[]
): DealNotice[] {
  if (!fresh.length) return inbox as DealNotice[];
  const ids = new Set(fresh.map((n) => n.setId));
  let next: DealNotice[] = [
    ...fresh.map((n) => ({ ...n, read: false })),
    ...inbox.filter((n) => !ids.has(n.setId)),
  ];
  while (next.length > MAX_NOTICES) {
    const i = next.map((n) => n.read).lastIndexOf(true);
    next = next.filter((_, j) => j !== (i === -1 ? next.length - 1 : i));
  }
  return next;
}

export const unreadDeals = (inbox: readonly DealNotice[]): number =>
  inbox.filter((n) => !n.read).length;

/** Every entry read (the same list back when nothing was unread). */
export function markDealsRead(inbox: DealNotice[]): DealNotice[] {
  return unreadDeals(inbox) ? inbox.map((n) => (n.read ? n : { ...n, read: true })) : inbox;
}

/** One entry read. */
export function markDealRead(inbox: DealNotice[], setId: string): DealNotice[] {
  return inbox.some((n) => n.setId === setId && !n.read)
    ? inbox.map((n) => (n.setId === setId ? { ...n, read: true } : n))
    : inbox;
}
