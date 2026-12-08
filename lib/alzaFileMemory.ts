// The alza.hu product pages found per set (lib/alza.ts, AlzaMemory), kept in a small JSON file in
// a service's data folder so a restart still goes straight to the set's product page:
//
//   { "version": 1, "products": { "42143": { "url": "https://www.alza.hu/...htm", "code": "LO42143", "at": 7 } } }
//
// `at` is a counter that says which entry is newest (JSON objects list number-like keys in number
// order, so the file's own order cannot). Nothing else is stored: no price, no cookie.
//
// The file is only a convenience. A missing file is an empty memory; a file that is corrupt, or
// holds entries of another shape, is read as far as it is valid (a corrupt one as empty) and one
// warning says so; a write that fails warns and the memory goes on in this process. It is written
// only when an entry changed, through a temporary file renamed over it.

import fs from 'node:fs';
import path from 'node:path';
import { ALZA_MEMORY_CAP, alzaProductUrl, type AlzaMemory } from './alza.js';
import { cleanSetNumber } from './kocka.js';

/** The file's name in a service's data folder (lt-lookup and lt-prices each keep their own). */
export const ALZA_MEMORY_FILE = 'alza-products.json';

interface Entry {
  url: string;
  code: string;
  at: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const firstLine = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 200);

export function createFileAlzaMemory(
  file: string,
  warn: (message: string) => void = () => {}
): AlzaMemory {
  let entries: Map<string, Entry> | null = null;
  let clock = 0;
  let warnedWrite = false;

  const load = (): Map<string, Entry> => {
    if (entries) return entries;
    const loaded = new Map<string, Entry>();
    entries = loaded;
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT')
        warn(`alza.hu product memory ${file} could not be read (${firstLine(e)}); it starts empty`);
      return loaded;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      const products =
        isObject(parsed) && parsed.version === 1 && isObject(parsed.products)
          ? parsed.products
          : null;
      if (!products) throw new Error('not a version 1 product memory');
      const valid: [string, Entry][] = [];
      for (const [set, value] of Object.entries(products)) {
        if (cleanSetNumber(set) !== set || !isObject(value)) continue;
        const url = typeof value.url === 'string' ? alzaProductUrl(value.url) : null;
        if (!url || value.code !== `LO${set}`) continue;
        const at = typeof value.at === 'number' && Number.isFinite(value.at) ? value.at : 0;
        valid.push([set, { url, code: `LO${set}`, at }]);
      }
      valid.sort((a, b) => a[1].at - b[1].at);
      for (const [set, entry] of valid.slice(-ALZA_MEMORY_CAP)) {
        loaded.set(set, entry);
        clock = Math.max(clock, entry.at);
      }
    } catch (e) {
      loaded.clear();
      warn(`alza.hu product memory ${file} is not readable (${firstLine(e)}); it starts empty`);
    }
    return loaded;
  };

  const save = (map: Map<string, Entry>): void => {
    const products: Record<string, Entry> = {};
    for (const [set, entry] of map) products[set] = entry;
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, products }, null, 1), 'utf8');
      fs.renameSync(tmp, file);
    } catch (e) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* nothing left to clean */
      }
      if (!warnedWrite)
        warn(
          `alza.hu product memory ${file} could not be written (${firstLine(e)}); kept in memory`
        );
      warnedWrite = true;
    }
  };

  return {
    get: (setNumber) => load().get(setNumber)?.url ?? null,
    remember(setNumber, url) {
      const map = load();
      const set = cleanSetNumber(setNumber);
      const clean = alzaProductUrl(url);
      if (!set || set !== setNumber || !clean) return;
      if (map.get(set)?.url === clean) return;
      map.delete(set);
      clock += 1;
      map.set(set, { url: clean, code: `LO${set}`, at: clock });
      while (map.size > ALZA_MEMORY_CAP) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
      save(map);
    },
    forget(setNumber) {
      const map = load();
      if (map.delete(setNumber)) save(map);
    },
  };
}
