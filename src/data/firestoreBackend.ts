import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAt,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import { getDb } from '../lib/firebase';
import { OperationType, toDataError } from '../lib/dataErrors';
import { clampThreshold, isValidThreshold } from '../lib/deals';
import { onMissingDatabase } from '../lib/firestoreLog';
import { historyCacheKey, priceHistoryCache, type FetchedRows } from '../lib/priceHistoryCache';
import { toStoredSource } from '../lib/priceSources';
import { withSetDates } from '../lib/setDates';
import type { LegoSet, PriceHistory, PriceSource } from '../types';
import { withIsoDates } from '../../lib/data/timestamps';
import { DataError, type DataBackend } from './types';

const SETTINGS_COLLECTION = 'userSettings';

/**
 * A set document as the app uses it. createdAt/updatedAt arrive as
 * Timestamps; the app works with ISO strings. 'estimate' gives a set that was
 * just added its local time until the server's lands, rather than null.
 */
export function setFromDoc(d: QueryDocumentSnapshot): LegoSet {
  return withSetDates({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) } as LegoSet);
}

/** A price-history row as the app uses it: createdAt is a serverTimestamp(), 'date' a string. */
export function historyRowFromDoc(d: QueryDocumentSnapshot): PriceHistory {
  return withIsoDates({ id: d.id, ...d.data() }, ['createdAt']) as PriceHistory;
}

/**
 * What a history read gave the cache: every row to show, and the ones it may
 * remember (not a local write still waiting to be sent, and nothing at all when
 * the SDK answered from its own offline copy instead of the server).
 */
export function fetchedRows(snapshot: QuerySnapshot): FetchedRows {
  const rows: PriceHistory[] = [];
  const settled: PriceHistory[] = [];
  for (const d of snapshot.docs) {
    const row = historyRowFromDoc(d);
    rows.push(row);
    if (!d.metadata.hasPendingWrites) settled.push(row);
  }
  return { rows, settled, fromServer: !snapshot.metadata.fromCache };
}

/** The query every reader of the account's sets uses, so the SDK shares one listener. */
export const setsQuery = (uid: string) =>
  query(collection(getDb(), 'sets'), where('userId', '==', uid), orderBy('createdAt', 'desc'));

/**
 * Resolves when the server answers one of the account's sets, rejects when it
 * fails or stays silent (a missing database only logs and retries, so the
 * timeout is what ends that). The website tries a failed Firestore again with
 * this while it shows the desktop's copy instead.
 */
export async function probeFirestore(uid: string, timeoutMs = 20_000): Promise<void> {
  const q = query(collection(getDb(), 'sets'), where('userId', '==', uid), limit(1));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      getDocsFromServer(q),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Firestore did not answer')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** One user's data in Firestore: sets/, sets/{id}/priceHistory and userSettings/{uid}. */
export function createFirestoreBackend(uid: string): DataBackend {
  const db = getDb();

  return {
    capabilities: { registries: true, publicPlannedList: true, firestoreWorker: true },

    subscribeSets(onSets, onError) {
      // Firestore only logs a missing database and serves its empty cache, so
      // without this the collection would just look empty (firestoreLog.ts).
      let missing = false;
      const offMissing = onMissingDatabase((id) => {
        if (missing) return;
        missing = true;
        onError(
          new DataError(
            `The Firestore database "${id}" was not found. Check the database name in the Firebase config.`,
            'not-found'
          )
        );
      });
      const off = onSnapshot(
        setsQuery(uid),
        (snapshot) => {
          // While the database is missing, a cached snapshot says nothing.
          if (missing && snapshot.metadata.fromCache) return;
          missing = false;
          const sets: LegoSet[] = [];
          snapshot.forEach((d) => {
            sets.push(setFromDoc(d));
          });
          onSets(sets);
        },
        (err) => onError(toDataError(err, OperationType.LIST, 'sets'))
      );
      return () => {
        offMissing();
        off();
      };
    },

    async addSet(setData) {
      try {
        await addDoc(collection(db, 'sets'), {
          ...setData,
          userId: uid,
          // createdAt must be the server's time (the create rule checks it);
          // addedAt keeps the date the set was really added, so an uploaded
          // local collection keeps its order.
          addedAt: typeof setData.addedAt === 'string' ? setData.addedAt : new Date().toISOString(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        throw toDataError(err, OperationType.CREATE, 'sets');
      }
    },

    async updateSet(id, updates) {
      try {
        await updateDoc(doc(db, 'sets', id), { ...updates, updatedAt: serverTimestamp() });
      } catch (err) {
        throw toDataError(err, OperationType.UPDATE, `sets/${id}`);
      }
    },

    async deleteSet(id) {
      try {
        await deleteDoc(doc(db, 'sets', id));
      } catch (err) {
        throw toDataError(err, OperationType.DELETE, `sets/${id}`);
      }
    },

    async addPriceHistory(setId, row) {
      try {
        await addDoc(collection(db, 'sets', setId, 'priceHistory'), {
          ...row,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        throw toDataError(err, OperationType.CREATE, `sets/${setId}/priceHistory`);
      }
    },

    async getPriceHistory(setId) {
      try {
        // Rows are only ever created, each with the server's createdAt, so the
        // copy of an earlier read stays right and only the rows created since
        // are read (src/lib/priceHistoryCache.ts). Both orderings are single
        // fields, which Firestore indexes on its own; the rules read no query field.
        const rows = collection(db, 'sets', setId, 'priceHistory');
        return await priceHistoryCache.read(historyCacheKey(uid, setId), {
          all: async () => fetchedRows(await getDocs(query(rows, orderBy('date', 'asc')))),
          since: async (since) =>
            fetchedRows(
              await getDocs(query(rows, orderBy('createdAt', 'asc'), startAt(new Date(since))))
            ),
        });
      } catch (err) {
        throw toDataError(err, OperationType.GET, `sets/${setId}/priceHistory`);
      }
    },

    subscribePriceSources(onSources, onError) {
      return onSnapshot(
        doc(db, SETTINGS_COLLECTION, uid),
        (snap) => {
          const stored = snap.data()?.priceSources;
          onSources(
            Array.isArray(stored) && stored.length > 0 ? (stored as PriceSource[]) : null,
            snap.metadata.fromCache
          );
        },
        onError
      );
    },

    // A merge, so the global deal percentage in the same document stays (and
    // the percentage's own save below leaves the list alone).
    async savePriceSources(sources) {
      await setDoc(
        doc(db, SETTINGS_COLLECTION, uid),
        {
          priceSources: sources.map(toStoredSource),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    },

    // The same document as the price sources: the SDK shares one listener for
    // both, so the percentage costs no read of its own.
    subscribeDealThreshold(onThreshold, onError) {
      return onSnapshot(
        doc(db, SETTINGS_COLLECTION, uid),
        (snap) => {
          const stored = snap.data()?.dealThreshold;
          onThreshold(isValidThreshold(stored) ? stored : null);
        },
        onError
      );
    },

    async saveDealThreshold(threshold) {
      await setDoc(
        doc(db, SETTINGS_COLLECTION, uid),
        { dealThreshold: clampThreshold(threshold), updatedAt: new Date().toISOString() },
        { merge: true }
      );
    },
  };
}
