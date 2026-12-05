import { useEffect, useMemo, useState } from 'react';
import type { LegoSet } from '../types';
import { readStoredJson, writeStored } from '../lib/storage';
import {
  PRICE_DROPS_STORAGE_KEY,
  applyReadings,
  countPriceDrops,
  sanitizeDropMap,
  type DropMap,
} from '../lib/priceDrops';

/**
 * The number of planned sets whose price dropped at the last refresh (src/lib/priceDrops.ts), for the tray icon and
 * the app icon. Each refresh of a set is noted on this device (localStorage) so the next one can be compared with it.
 *
 * `enabled` is off while the sets load, after a load error and in demo mode: the count is then null ("not known", so
 * the icon is left as it was), and nothing is noted from a list that may be partial.
 */
export function usePriceDrops(sets: LegoSet[], enabled: boolean): number | null {
  const [map, setMap] = useState<DropMap>(() =>
    sanitizeDropMap(readStoredJson<unknown>(PRICE_DROPS_STORAGE_KEY, {}))
  );
  // The count is taken from the updated map at once, so it never shows the old reading for a render.
  const applied = useMemo(() => (enabled ? applyReadings(map, sets) : map), [enabled, map, sets]);

  useEffect(() => {
    if (applied === map) return;
    writeStored(PRICE_DROPS_STORAGE_KEY, applied);
    setMap(applied);
  }, [applied, map]);

  return useMemo(() => (enabled ? countPriceDrops(sets, applied) : null), [enabled, sets, applied]);
}
