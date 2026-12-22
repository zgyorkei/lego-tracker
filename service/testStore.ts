// Firestore in memory for the service's tests: versions, preconditions and
// server times as the REST commit (firestoreRest.ts) applies them.

import type { FirestoreRest, RestDoc, RestWrite } from './firestoreRest';

export const SERVER_TIME = 'SERVER_TIME';

export function memoryStore(seed: Record<string, Record<string, unknown>> = {}) {
  const docs = new Map<string, { data: Record<string, unknown>; version: number }>();
  let clock = 0;
  for (const [p, data] of Object.entries(seed)) docs.set(p, { data, version: ++clock });
  const commits: RestWrite[][] = [];
  const queries: { collection: string; equals: Record<string, string> }[] = [];
  /** The path of every single-document read, in order. */
  const gets: string[] = [];
  const store: FirestoreRest = {
    get(p) {
      gets.push(p);
      const d = docs.get(p);
      return Promise.resolve(
        d
          ? { id: p.split('/').pop()!, data: structuredClone(d.data), version: String(d.version) }
          : null
      );
    },
    where(collection, equals) {
      queries.push({ collection, equals });
      const out: RestDoc[] = [];
      for (const [p, d] of docs) {
        const parts = p.split('/');
        if (
          parts.length === 2 &&
          parts[0] === collection &&
          Object.entries(equals).every(([field, value]) => d.data[field] === value)
        )
          out.push({ id: parts[1], data: structuredClone(d.data), version: String(d.version) });
      }
      return Promise.resolve(out);
    },
    commit(writes) {
      commits.push(writes);
      for (const w of writes) {
        const d = docs.get(w.path);
        const pre = w.precondition;
        if (pre && 'exists' in pre && pre.exists !== Boolean(d)) return Promise.resolve(false);
        if (pre && 'version' in pre && (!d || String(d.version) !== pre.version))
          return Promise.resolve(false);
      }
      for (const w of writes) {
        const d = docs.get(w.path);
        const fields = structuredClone(w.fields);
        const data = w.mask
          ? { ...(d?.data ?? {}), ...Object.fromEntries(w.mask.map((k) => [k, fields[k]])) }
          : fields;
        for (const k of w.serverTime ?? []) data[k] = SERVER_TIME;
        docs.set(w.path, { data, version: ++clock });
      }
      return Promise.resolve(true);
    },
  };
  return { store, docs, commits, queries, gets };
}
