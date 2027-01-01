import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LegoSet, PriceSource } from '../types';
import { readStoredJson, writeStored } from '../lib/storage';
import { dealInfo, thresholdOf } from '../lib/deals';
import {
  EMPTY_WATCH,
  addDealNotices,
  dealInboxKey,
  dealSince,
  dealWatchKey,
  markDealRead,
  markDealsRead,
  sanitizeDealInbox,
  sanitizeWatch,
  stepDealWatch,
  type DealNotice,
  type DealWatchState,
} from '../lib/dealWatch';

export interface DealWatch {
  /** When each current deal began on this device (not the Deals order since LT.DEALS.PRICE-ORDER: that is by price). */
  since: Record<string, string>;
  /** The bell's deal entries, newest first. */
  inbox: DealNotice[];
  readAll: () => void;
  readOne: (setId: string) => void;
}

const NO_INBOX: DealNotice[] = [];

/**
 * Watches the planned sets as they load and change (no read of its own) and
 * notes when each becomes a deal: the time it began, and one bell entry per
 * crossing (src/lib/dealWatch.ts). Kept per account on this device.
 * `uid` null (signed out, Demo Mode, sets still loading) watches nothing.
 */
export function useDealWatch(
  sets: readonly LegoSet[],
  priceSources: PriceSource[],
  global: number,
  uid: string | null
): DealWatch {
  const [state, setState] = useState<DealWatchState>(EMPTY_WATCH);
  const [inbox, setInbox] = useState<DealNotice[]>(NO_INBOX);
  const stateRef = useRef(state);
  const inboxRef = useRef(inbox);
  const loadedFor = useRef<string | null>(null);

  // The account's stored copy, read again when the account changes.
  useEffect(() => {
    if (!uid) {
      loadedFor.current = null;
      stateRef.current = EMPTY_WATCH;
      inboxRef.current = NO_INBOX;
      setState(EMPTY_WATCH);
      setInbox(NO_INBOX);
      return;
    }
    const stored = sanitizeWatch(readStoredJson<unknown>(dealWatchKey(uid), null));
    const storedInbox = sanitizeDealInbox(readStoredJson<unknown>(dealInboxKey(uid), []));
    stateRef.current = stored;
    inboxRef.current = storedInbox;
    loadedFor.current = uid;
    setState(stored);
    setInbox(storedInbox);
  }, [uid]);

  const commitInbox = useCallback(
    (next: DealNotice[]) => {
      if (!uid || next === inboxRef.current) return;
      inboxRef.current = next;
      setInbox(next);
      writeStored(dealInboxKey(uid), next);
    },
    [uid]
  );

  useEffect(() => {
    if (!uid || loadedFor.current !== uid) return;
    const now = Date.now();
    const planned = sets.filter((s) => s.status === 'planned');
    const infos = new Map(planned.map((s) => [s.id, dealInfo(s, priceSources, global, now)]));
    const looks = planned.map((s) => ({
      id: s.id,
      deal: Boolean(infos.get(s.id)?.deal),
      threshold: thresholdOf(s, global),
    }));
    const at = new Date(now).toISOString();
    const { state: next, crossed } = stepDealWatch(stateRef.current, looks, at);
    if (next !== stateRef.current) {
      stateRef.current = next;
      setState(next);
      writeStored(dealWatchKey(uid), next);
    }
    if (crossed.length) {
      const fresh = crossed.map((id) => {
        const set = planned.find((s) => s.id === id)!;
        return {
          setId: id,
          setNumber: set.setNumber,
          name: set.name,
          discount: infos.get(id)?.discount ?? 0,
          at,
        };
      });
      commitInbox(addDealNotices(inboxRef.current, fresh));
    }
  }, [sets, priceSources, global, uid, commitInbox]);

  const since = useMemo(() => dealSince(state), [state]);
  const readAll = useCallback(() => commitInbox(markDealsRead(inboxRef.current)), [commitInbox]);
  const readOne = useCallback(
    (setId: string) => commitInbox(markDealRead(inboxRef.current, setId)),
    [commitInbox]
  );
  return { since, inbox, readAll, readOne };
}
