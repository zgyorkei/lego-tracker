// What the lt-prices service itself read from Firestore since the free quota last
// reset (LT.REFRESH-STRIP.429). The quota is 50,000 reads a day for the whole
// project and Firebase's console is the only place that shows what was spent, so
// when the service's log first said "429" nothing said how much of it was this
// service's. This counts its own reads by collection (service/firestoreRest.ts
// `onRead`), in memory, and the service prints the tally when the quota runs out
// and in /status. It is a count of what it asked for, not Firestore's bill: the
// website, the other PCs and the other apps in the project are not in it.

import { nextQuotaReset } from '../src/lib/quotaReset';

export interface ReadTally {
  /** When counting began in this quota period: the service's start or the reset, whichever is later (ISO). */
  since: string;
  total: number;
  /** Documents read by collection, the most first. */
  by: { collection: string; documents: number }[];
}

export interface ReadMeter {
  add(collection: string, documents: number): void;
  tally(): ReadTally;
  /** One sentence for the log: the total and the biggest collections. */
  line(): string;
}

/** The collections named in the sentence: the rest are one "other" count. */
const NAMED = 4;

export function createReadMeter(now: () => Date = () => new Date()): ReadMeter {
  // The quota period ends at the next reset: counting starts again after it.
  let periodEnd = nextQuotaReset(now()).getTime();
  let since = now();
  let counts = new Map<string, number>();

  const roll = () => {
    const t = now();
    if (t.getTime() < periodEnd) return;
    counts = new Map();
    since = new Date(periodEnd);
    periodEnd = nextQuotaReset(t).getTime();
  };

  const tally = (): ReadTally => {
    roll();
    const by = [...counts.entries()]
      .map(([collection, documents]) => ({ collection, documents }))
      .sort((a, b) => b.documents - a.documents || a.collection.localeCompare(b.collection));
    return { since: since.toISOString(), total: by.reduce((n, c) => n + c.documents, 0), by };
  };

  return {
    add(collection, documents) {
      roll();
      if (!(documents > 0)) return;
      counts.set(collection, (counts.get(collection) ?? 0) + documents);
    },
    tally,
    line() {
      const t = tally();
      const n = (v: number) => v.toLocaleString('en-US');
      if (t.total === 0) return `this service has read nothing since ${t.since}`;
      const named = t.by.slice(0, NAMED).map((c) => `${c.collection} ${n(c.documents)}`);
      const rest = t.by.slice(NAMED).reduce((sum, c) => sum + c.documents, 0);
      if (rest > 0) named.push(`other ${n(rest)}`);
      return `this service has read ${n(t.total)} documents since ${t.since} (${named.join(', ')})`;
    },
  };
}
