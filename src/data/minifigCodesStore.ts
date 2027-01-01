import { collection, doc, getDocs, writeBatch } from 'firebase/firestore';
import { getDb } from '../lib/firebase';
import { toTableSeries, type TableSeries } from '../../lib/minifigCodes';
import type { RemoteTable } from '../lib/scannerTable';

/** How long a write waits for the server before it is left to the SDK, which keeps it and sends it later. */
const WRITE_WAIT_MS = 10_000;

/**
 * The account's Scanner table in Firestore (LT.SCANNER.MAKE): `minifigCodes/{uid}/series/{seriesId}`, one document per
 * series (firestore.rules, owner only). A read is one query of about a dozen documents; a write is one batch of the
 * series that changed. Only the fields the rules allow are written (the id is the document's own).
 */
export function firestoreMinifigTable(uid: string): RemoteTable {
  const seriesOf = () => collection(getDb(), 'minifigCodes', uid, 'series');
  return {
    async read() {
      const snap = await getDocs(seriesOf());
      return snap.docs
        .map((d) => toTableSeries(d.id, d.data()))
        .filter((s): s is TableSeries => s != null);
    },
    async write(series) {
      if (series.length === 0) return;
      const batch = writeBatch(getDb());
      for (const s of series) {
        batch.set(doc(seriesOf(), s.id), {
          name: s.name,
          set: s.set,
          year: s.year,
          figures: s.figures.map((f) => ({
            slug: f.slug,
            name: f.name,
            image: f.image,
            codes: f.codes.map((c) => ({
              code: c.code,
              factory: c.factory,
              year: c.year,
              sources: c.sources,
            })),
          })),
          updatedAt: s.updatedAt,
        });
      }
      // Offline, a commit waits for the server for ever; the SDK keeps the batch and sends it later, so the scan goes on.
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        batch.commit(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, WRITE_WAIT_MS);
        }),
      ]).finally(() => clearTimeout(timer));
    },
  };
}
