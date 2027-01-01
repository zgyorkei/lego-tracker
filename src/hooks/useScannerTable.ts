import { useCallback, useEffect, useMemo, useState } from 'react';
import { firestoreMinifigTable } from '../data/minifigCodesStore';
import {
  createScannerTable,
  readSourcesAnswer,
  readTableSeries,
  type Resolved,
  type TableState,
} from '../lib/scannerTable';

/** The seed, loaded only when the Scanner opens (about 100 KB of JSON, its own chunk). */
async function loadSeed() {
  const mod = await import('../../lib/minifig-codes-seed.json');
  const seed = mod.default as { fetchedAt: string; series: unknown };
  return { fetchedAt: seed.fetchedAt, series: readTableSeries(seed.series) };
}

async function fetchSources() {
  const res = await fetch('/api/minifig-codes/sources', {
    headers: { Accept: 'application/json' },
  });
  const body: unknown = await res
    .json()
    .catch(() => ({ error: `The server answered ${res.status}` }));
  if (!res.ok) {
    const error = (body as { error?: unknown }).error;
    throw new Error(typeof error === 'string' ? error : `The server answered ${res.status}`);
  }
  return readSourcesAnswer(body);
}

const localStore = {
  get: (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key: string, value: string) => localStorage.setItem(key, value),
};

/**
 * The Scanner's code table (LT.SCANNER.MAKE): `remoteUid` is the signed-in Firestore account (its table in
 * `minifigCodes/{uid}`), null in Demo Mode and on the Drive backend (the seed and the device copy only). Loads once when
 * the Scanner opens; no timer, no listener.
 */
export function useScannerTable(remoteUid: string | null, deviceKey: string) {
  const table = useMemo(
    () =>
      createScannerTable({
        remote: remoteUid ? firestoreMinifigTable(remoteUid) : null,
        deviceKey,
        store: localStore,
        loadSeed,
        fetchSources,
        now: () => Date.now(),
      }),
    [remoteUid, deviceKey]
  );
  const [state, setState] = useState<TableState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    table
      .load()
      .then((s) => live && setState(s))
      .catch((err: unknown) => {
        if (live)
          setLoadError(err instanceof Error ? err.message : 'The box codes could not be loaded');
      });
    return () => {
      live = false;
    };
  }, [table]);

  const resolve = useCallback(
    async (input: string): Promise<Resolved> => {
      const out = await table.resolve(input);
      setState(table.current());
      return out;
    },
    [table]
  );

  return { state, loadError, resolve };
}
