import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { getDb } from '../lib/firebase';
import { DEMO_REGISTRY, DEMO_RESERVATIONS } from '../demoData';
import type { SearchRegistry } from '../lib/setSearch';
import type { Registry } from '../types';

const NONE: SearchRegistry[] = [];

/** Demo Mode's registry, with its one reservation: built in, never anybody's. */
const DEMO_SEARCH_REGISTRIES: SearchRegistry[] = [
  {
    id: DEMO_REGISTRY.id,
    title: DEMO_REGISTRY.title,
    sets: DEMO_REGISTRY.sets.map((s) => ({ id: s.id, setNumber: s.setNumber, name: s.name })),
    reservations: Object.fromEntries(
      Object.entries(DEMO_RESERVATIONS).map(([setId, r]) => [setId, r.reservedBy])
    ),
  },
];

type Header = Pick<SearchRegistry, 'id' | 'title' | 'sets'>;

/**
 * The user's gift registries and who reserved what, for the header search.
 *
 * Lazy: nothing is read until `enabled` is true (the search switches it on at
 * its first focus), so a page that never searches costs no Firestore reads.
 * Pass a null `uid` where registries do not exist (no Firebase, the desktop's
 * "On this PC only" mode, the website reading the desktop's copy through Drive):
 * the search then simply has no registry group. A failed read does the same, it
 * never breaks the search.
 */
export function useSearchRegistries(
  enabled: boolean,
  uid: string | null,
  demo: boolean
): SearchRegistry[] {
  const [headers, setHeaders] = useState<Header[]>([]);
  const [reserved, setReserved] = useState<Record<string, Record<string, string>>>({});
  const live = enabled && !demo && !!uid;

  useEffect(() => {
    if (!live || !uid) return;
    let unsub: (() => void) | undefined;
    try {
      const q = query(collection(getDb(), 'registries'), where('userId', '==', uid));
      unsub = onSnapshot(
        q,
        (snap) => {
          const next: Header[] = [];
          snap.forEach((d) => {
            const data = d.data() as Partial<Registry>;
            next.push({
              id: d.id,
              title: typeof data.title === 'string' ? data.title : '',
              sets: (data.sets ?? []).map((s) => ({
                id: s.id,
                setNumber: s.setNumber,
                name: s.name,
              })),
            });
          });
          setHeaders(next);
        },
        () => setHeaders([])
      );
    } catch {
      // Firebase is not set up here: no registries.
    }
    return () => unsub?.();
  }, [live, uid]);

  // One listener per registry for its reservations; a handful at most.
  const idsKey = headers.map((h) => h.id).join('|');
  useEffect(() => {
    if (!live || idsKey === '') return;
    const unsubs: (() => void)[] = [];
    try {
      for (const id of idsKey.split('|')) {
        unsubs.push(
          onSnapshot(
            collection(getDb(), 'registries', id, 'reservations'),
            (snap) => {
              const byWho: Record<string, string> = {};
              snap.forEach((d) => {
                const who = (d.data() as { reservedBy?: unknown }).reservedBy;
                if (typeof who === 'string' && who) byWho[d.id] = who;
              });
              setReserved((prev) => ({ ...prev, [id]: byWho }));
            },
            () => {}
          )
        );
      }
    } catch {
      // Firebase is not set up here: nobody reserved anything we can see.
    }
    return () => unsubs.forEach((u) => u());
  }, [live, idsKey]);

  return useMemo(() => {
    if (demo) return enabled ? DEMO_SEARCH_REGISTRIES : NONE;
    if (!live || headers.length === 0) return NONE;
    return headers.map((h) => ({ ...h, reservations: reserved[h.id] ?? {} }));
  }, [demo, enabled, live, headers, reserved]);
}
